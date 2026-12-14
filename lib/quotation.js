'use strict';

function invalid(message) { throw Object.assign(new Error(message), { statusCode: 400 }); }

function text(value, field, maxLength) {
  const result = String(value ?? '');
  if (result.length > maxLength) invalid(`${field} must contain at most ${maxLength} characters.`);
  return result;
}

function date(value, field) {
  if (value === '' || value === undefined || value === null) return null;
  const raw = String(value);
  const match = raw.match(/^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/);
  const parsed = new Date(match ? Number(match[1]) : raw);
  if (Number.isNaN(parsed.getTime())) invalid(`${field} must contain a valid date.`);
  const day = parsed.toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw) && raw !== day) invalid(`${field} must contain a valid calendar date.`);
  return day;
}

function decimal(value, field, precision, scale) {
  if (value === '' || value === undefined || value === null) return undefined;
  const result = String(value);
  if (!/^\d+(?:\.\d+)?$/.test(result)) invalid(`${field} must be a non-negative decimal number.`);
  const [whole, fraction = ''] = result.split('.');
  if (whole.replace(/^0+/, '').length > precision - scale || fraction.length > scale) invalid(`${field} exceeds SAP's ${precision}-digit precision or ${scale} decimal places.`);
  return result;
}

const chargeFields = ['PFCharges', 'InstallationSoftwareCharges', 'Freight', 'Insurance'];

function quotationCharges(header = {}) {
  return Object.fromEntries(chargeFields.filter(field => Object.hasOwn(header, field))
    .map(field => [field, header[field]]));
}

function prepareQuotationCharges(body) {
  return Object.fromEntries(Object.entries(quotationCharges(body))
    .map(([field, amount]) => [field, decimal(amount, field, 15, 3) ?? null]));
}

function prepareQuotation(body, { invitationId, rfqHeader }) {
  const submissionDate = date(body.QuotationSubmissionDate, 'QuotationSubmissionDate');
  // Use entity JSON writes: SAP's generated function import rejects null dates
  // in URL parameters even though the entity properties are nullable.
  const header = {
    RFQNumber: text(body.RFQNumber, 'RFQNumber', 10).trim(),
    InvitationID: text(invitationId, 'InvitationID', 36),
    PaymentTerms: text(body.PaymentTerms, 'PaymentTerms', 10),
    SupplyLocation: text(body.SupplyLocation, 'SupplyLocation', 100),
    QuotationValidTill: date(body.QuotationValidTill, 'QuotationValidTill'),
    RFQdueDate: date(rfqHeader.QuotationDeadline, 'RFQdueDate'),
    Currency: text(rfqHeader.DocumentCurrency || body.Currency, 'Currency', 5),
    FreightIncoterms: text(body.FreightIncoterms, 'FreightIncoterms', 10),
    HeaderRemarks: text(body.HeaderRemarks, 'HeaderRemarks', 500),
    SAP_Description: text(body.SAP_Description, 'SAP_Description', 80)
  };
  for (const field of ['QuotationValidTill', 'RFQdueDate']) {
    header[field] = header[field] === null ? null : `/Date(${Date.parse(`${header[field]}T00:00:00Z`)})/`;
  }
  if (body.Items !== undefined && !Array.isArray(body.Items)) invalid('Quotation items must be an array.');
  if (body.Items?.length > 500) invalid('A quotation can contain at most 500 items.');
  const seen = new Set();
  for (const item of body.Items || []) {
    if (!item || typeof item !== 'object') invalid('Each quotation item must be an object.');
    const itemNumber = text(item.RFQItem, 'RFQItem', 5).trim();
    if (!itemNumber || seen.has(itemNumber)) invalid('Each quotation item needs a unique RFQ item number.');
    seen.add(itemNumber);
    for (const field of ['MaterialDescription', 'SpecialConditions']) text(item[field], field, 500);
    for (const field of ['QuotedQuantity', 'RequestedQuantity', 'Price']) {
      decimal(item[field], field, field === 'Price' ? 15 : 13, field === 'Price' ? 2 : 3);
    }
    date(item.DeliveryDate, 'DeliveryDate');
  }
  return { header, charges: prepareQuotationCharges(body), items: [], submissionDate };
}

function prepareSubmittedQuotationRevision(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('Quotation revision must be an object.');
  const header = {};
  for (const [field, length] of Object.entries({ PaymentTerms: 4, IncotermsClassification: 3, IncotermsTransferLocation: 28 })) {
    if (Object.hasOwn(body, field)) header[field] = text(body[field], field, length);
  }
  const dateField = (source, target, field) => {
    if (!Object.hasOwn(source, field)) return;
    const day = date(source[field], field);
    target[field] = day ? `/Date(${Date.parse(`${day}T00:00:00Z`)})/` : null;
  };
  dateField(body, header, 'BindingPeriodValidityEndDate');
  const inputItems = body.Items ?? [];
  if (!Array.isArray(inputItems) || inputItems.length > 500) invalid('A revision must contain at most 500 quotation items.');
  const items = new Map();
  const deliveryDates = new Map();
  const itemRemarks = new Map();
  for (const item of inputItems) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) invalid('Each quotation item must be an object.');
    const key = text(item.SupplierQuotationItem, 'SupplierQuotationItem', 5).trim();
    if (!/^\d+$/.test(key) || items.has(key)) invalid('Each revision item needs a unique quotation item number.');
    const patch = {};
    for (const [field, precision, scale] of [
      ['ScheduleLineOrderQuantity', 13, 3], ['NetPriceAmount', 11, 3], ['NetPriceQuantity', 5, 0]
    ]) {
      if (!Object.hasOwn(item, field)) continue;
      patch[field] = decimal(item[field], field, precision, scale);
      if (patch[field] === undefined || (field === 'NetPriceQuantity' && Number(patch[field]) === 0)) invalid(`Enter a valid ${field}.`);
    }
    const delivery = {};
    dateField(item, delivery, 'ScheduleLineDeliveryDate');
    if (Object.hasOwn(delivery, 'ScheduleLineDeliveryDate')) deliveryDates.set(key, delivery.ScheduleLineDeliveryDate);
    if (Object.hasOwn(item, 'ItemRemarks')) itemRemarks.set(key, text(item.ItemRemarks, 'ItemRemarks', 500));
    items.set(key, patch);
  }
  return { header, items, deliveryDates, itemRemarks };
}

module.exports = { chargeFields, quotationCharges, prepareQuotationCharges, prepareQuotation, prepareSubmittedQuotationRevision };
