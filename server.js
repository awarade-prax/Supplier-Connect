'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const { getSmtpConfig, sendMail, mailError } = require('./lib/mail');
const { chargeFields, quotationCharges, prepareQuotationCharges, prepareQuotation, prepareSubmittedQuotationRevision } = require('./lib/quotation');

const cliPort = process.argv[2] && /^\d+$/.test(process.argv[2]) ? Number(process.argv[2]) : undefined;
const PORT = Number(process.env.PORT || cliPort || 3000);
const ROOT = __dirname;
const SERVICE_ROOT = (process.env.SAP_ODATA_SERVICE_ROOT || 'https://my426023-api.s4hana.cloud.sap/sap/opu/odata/sap/YY1_SUPPLIER_ONBOARDING_CDS').replace(/\/$/, '');
const BP_SERVICE_ROOT = (process.env.SAP_BP_ODATA_SERVICE_ROOT || `${new URL(SERVICE_ROOT).origin}/sap/opu/odata/sap/API_BUSINESS_PARTNER`).replace(/\/$/, '');
const RFQ_SERVICE_ROOT = (process.env.SAP_RFQ_ODATA_SERVICE_ROOT || `${new URL(SERVICE_ROOT).origin}/sap/opu/odata/sap/Z_RFQ_SUPP_PORTAL_SB`).replace(/\/$/, '');
const QUOTATION_CBO_SERVICE_ROOT = (process.env.SAP_QUOTATION_CBO_SERVICE_ROOT || `${new URL(SERVICE_ROOT).origin}/sap/opu/odata/sap/YY1_QUOTATIONPORTAL_CDS`).replace(/\/$/, '');
const QUOTATION_COMPARISON_SERVICE_ROOT = (process.env.SAP_QUOTATION_COMPARISON_SERVICE_ROOT || `${new URL(SERVICE_ROOT).origin}/sap/opu/odata/sap/YY1_SUPPQTNCOMPARE_CDS`).replace(/\/$/, '');
const RFQ_PORTAL_SERVICE_ROOT = (process.env.SAP_RFQ_PORTAL_ODATA_SERVICE_ROOT || `${new URL(SERVICE_ROOT).origin}/sap/opu/odata/sap/YY1_RFQ_PORTAL_CDS`).replace(/\/$/, '');
const QTN_PROCESS_SERVICE_ROOT = (process.env.SAP_QTN_PROCESS_SERVICE_ROOT || `${new URL(SERVICE_ROOT).origin}/sap/opu/odata/sap/API_QTN_PROCESS_SRV`).replace(/\/$/, '');
const SUBMITTED_QUOTATION_SERVICE_ROOT = (process.env.SAP_SUBMITTED_QUOTATION_ODATA_SERVICE_ROOT || '').trim().replace(/\/$/, '');
const RFQ_INVITATION_TOKEN = /^rfq_[a-f0-9]{64}$/;
const SAP_UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const rfqInvitationQueues = new Map();
// The RFQ CBO metadata does not expose a link-opened field. Keep the successful
// access-token events for the running portal process so PO Inbox can distinguish
// sent-but-unopened invitations from invitations the supplier actually opened.
const openedRfqInvitationTokens = new Set();
const OPEN_PO_SERVICE_ROOT = (process.env.SAP_OPEN_PO_ODATA_SERVICE_ROOT || `${new URL(SERVICE_ROOT).origin}/sap/opu/odata4/sap/z_openpo_supp_portal_sb/srvd_a2x/sap/z_openpo_supp_portal_sd/0001`).replace(/\/$/, '');
const DELIVERY_SCHEDULE_SERVICE_ROOT = (process.env.SAP_DELIVERY_SCHEDULE_ODATA_SERVICE_ROOT || `${new URL(SERVICE_ROOT).origin}/sap/opu/odata4/sap/z_sa_po_openlines_bind/srvd_a2x/sap/z_sa_po_openlines_def/0001`).replace(/\/$/, '');
const OPEN_PO_ENTITY_SETS = new Set(['OpenPOHeader', 'OpenPOItem', 'OpenPOItemHistorySum', 'OpenPOItemScheduleSum']);
const ALL_PO_ENTITY_SETS = new Set(['AllPOHeader', 'AllPOItem']);
const SAP_USERNAME = process.env.SAP_USERNAME || '';
const SAP_PASSWORD = process.env.SAP_PASSWORD || '';
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '';
const CHILD_NAVIGATIONS = new Set(['to_BankData', 'to_Documents', 'to_PurchaseContact', 'to_SAPCreation', 'to_SupplierGeneralData', 'to_TaxRegistration']);
const SUPPLIER_CHILD_SETS = new Set([
  'YY1_SUPPLIERGENERALDATA_SUPPLI', 'YY1_TAXREGISTRATION_SUPPLIER_O',
  'YY1_BANKDATA_SUPPLIER_ONBOARDI', 'YY1_DOCUMENTS_SUPPLIER_ONBOARD',
  'YY1_PURCHASECONTACT_SUPPLIER_O', 'YY1_SAPCREATION_SUPPLIER_ONBOA'
]);
const ENTITY_SETS = new Set([
  'YY1_SUPPLIER_ONBOARDING', 'YY1_SUPPLIERGENERALDATA_SUPPLI', 'YY1_TAXREGISTRATION_SUPPLIER_O',
  'YY1_BANKDATA_SUPPLIER_ONBOARDI', 'YY1_DOCUMENTS_SUPPLIER_ONBOARD', 'YY1_PURCHASECONTACT_SUPPLIER_O',
  'YY1_PURCHASEAPPROVAL_SUPPLI000', 'YY1_FINANCEAPPROVAL_SUPPLIER_O', 'YY1_SAPCREATION_SUPPLIER_ONBOA',
  'YY1_SUPPLIERONBOARDINGSTATUS', 'YY1_SUPPLIERONBOARDINGMSMEFLAG', 'YY1_SUPPLIER_POSTING_STATUS',
  'YY1_SUPPLIER_PUR_FIN_STATUS', 'YY1_SUPPLIER_BANK_ACCOUNTTYPE', 'I_Scbo_ILM_Status_Text', 'P_Scbo_User'
]);
const RFQ_ENTITY_SETS = new Set(['RFQ_Header', 'RFQ_Bidder', 'RFQ_Item', 'Bidderwise_Open_RFQ']);
const COMPANY_RFQ_ENTITY_SETS = new Set(['Open_RFQ', 'RFQ_Item', 'RFQ_Header', 'RFQ_Bidder', 'Bidders_Pending_with_Quotation']);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

function send(res, status, body, contentType = 'application/json; charset=utf-8', extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': contentType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extraHeaders });
  res.end(body);
}

function corsHeaders(req) {
  const origin = req.headers.origin;
  if (!origin) return {};
  // The portal and API share this server, so same-origin requests need no CORS headers.
  // Cross-origin browser access is enabled only for the explicitly configured origin.
  if (!ALLOWED_ORIGIN || origin !== ALLOWED_ORIGIN) return {};
  return { 'Access-Control-Allow-Origin': ALLOWED_ORIGIN, 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Accept, X-CSRF-Token, If-Match, X-Supplier-Access-Token', 'Access-Control-Expose-Headers': 'ETag, X-CSRF-Token' };
}

function getAllowedODataPath(pathname) {
  const decoded = decodeURIComponent(pathname);
  if (ENTITY_SETS.has(decoded)) return { path: decoded, entity: decoded };
  const keyed = decoded.match(/^([A-Za-z0-9_]+)\(guid'[0-9a-fA-F-]{36}'\)$/);
  if (keyed && ENTITY_SETS.has(keyed[1])) return { path: decoded, entity: keyed[1] };
  const child = decoded.match(/^(YY1_SUPPLIER_ONBOARDING\(guid'[0-9a-fA-F-]{36}'\))\/(to_[A-Za-z]+)$/);
  if (child && CHILD_NAVIGATIONS.has(child[2])) return { path: decoded, entity: 'YY1_SUPPLIER_ONBOARDING' };
  return null;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function cleanHeader(value) { return String(value ?? '').replace(/[\r\n]/g, '').trim(); }

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) { chunks.push(chunk); if (Buffer.concat(chunks).length > 5 * 1024 * 1024) throw new Error('Request body exceeds 5 MB.'); }
  return Buffer.concat(chunks);
}

async function getCsrf(entity, serviceRoot = SERVICE_ROOT) {
  const response = await fetch(`${serviceRoot}/${encodeURIComponent(entity)}?$top=1`, { headers: { Authorization: `Basic ${Buffer.from(`${SAP_USERNAME}:${SAP_PASSWORD}`).toString('base64')}`, 'X-CSRF-Token': 'Fetch', Accept: 'application/json' } });
  const token = response.headers.get('x-csrf-token');
  await sapJson(response, 'SAP CSRF token request');
  if (!token) throw new Error('SAP did not provide a CSRF token. Check write access for this service.');
  const cookies = (response.headers.getSetCookie ? response.headers.getSetCookie() : [response.headers.get('set-cookie')].filter(Boolean)).map(value => value.split(';')[0]).join('; ');
  return { token, cookies };
}

function sapConnectionError(error) {
  const code = error.cause?.code || error.code;
  if (code === 'ENOTFOUND') return 'SAP hostname could not be resolved. Check the SAP service URLs in .env; replace your-sap-host with the actual SAP tenant hostname.';
  if (['CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'].includes(code)) return 'SAP TLS certificate verification failed. Configure the trusted corporate CA with NODE_EXTRA_CA_CERTS if your office network inspects HTTPS.';
  if (['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'ECONNREFUSED', 'ECONNRESET'].includes(code)) return 'Could not connect to SAP. Check office network, VPN, firewall, and proxy access to the SAP tenant.';
  return error.message === 'fetch failed' ? 'Could not connect to SAP. Run npm run check:sap for connection diagnostics.' : error.message;
}

async function sapJson(response, operation) {
  const text = await response.text();
  let payload = {};
  try { payload = text ? JSON.parse(text) : {}; } catch { payload = {}; }
  if (!response.ok) {
    const primary = payload?.error?.message?.value || payload?.error?.message || payload?.message;
    const details = payload?.error?.innererror?.errordetails;
    const detailMessages = Array.isArray(details) ? details.map(item => item?.message).filter(Boolean) : [];
    const message = [primary, ...detailMessages].map(value => typeof value === 'string' ? value : '').filter((value, index, all) => value && all.indexOf(value) === index).join(' — ');
    throw new Error(`${operation} failed (${response.status})${message ? `: ${message.slice(0, 700)}` : '.'}`);
  }
  return payload?.d || payload;
}

function extractSupplierQuotation(value) {
  if (!value || typeof value !== 'object') return '';
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = extractSupplierQuotation(entry);
      if (found) return found;
    }
    return '';
  }
  const direct = value.SupplierQuotation;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  for (const entry of Object.values(value)) {
    const found = extractSupplierQuotation(entry);
    if (found) return found;
  }
  return '';
}

function compactSapPayload(value) {
  if (Array.isArray(value)) return value.map(compactSapPayload).filter(item => item !== undefined);
  if (value && typeof value === 'object') {
    const result = {};
    for (const [key, entry] of Object.entries(value)) {
      const compacted = compactSapPayload(entry);
      if (compacted === '' || compacted === null || compacted === undefined || (Array.isArray(compacted) && !compacted.length)) continue;
      result[key] = compacted;
    }
    return result;
  }
  return value;
}

async function readSapCollection(serviceRoot, entitySet, query) {
  const response = await fetch(`${serviceRoot}/${entitySet}${query}`, { headers: sapAuthHeaders(), redirect: 'follow' });
  const data = await sapJson(response, `SAP read ${entitySet}`);
  return Array.isArray(data?.results) ? data.results : Array.isArray(data) ? data : data ? [data] : [];
}

async function getQuotationComparisonSuggestions(req, res, url) {
  if (req.method !== 'GET') return send(res, 405, JSON.stringify({ error: 'GET is required.' }));
  let supplierContext = Boolean(req.headers['x-supplier-access-token']) || url.searchParams.has('token');
  try { supplierContext ||= new URL(req.headers.referer).searchParams.has('token'); } catch { /* No referring page. */ }
  if (supplierContext) return send(res, 403, JSON.stringify({ error: 'Quotation Comparison is available in Company View.' }));
  const search = (url.searchParams.get('search') || '').trim();
  if (!search) return send(res, 200, JSON.stringify({ results: [] }));
  if (search.length > 40) return send(res, 400, JSON.stringify({ error: 'Search text must be 40 characters or fewer.' }));
  if (!SAP_USERNAME || !SAP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'SAP credentials are missing.' }));

  const results = new Map();
  try {
    const fields = ['RFQNumber', 'RFQDescription', 'PurchasingDocumentCategory', 'CompanyCode', 'PurchasingOrganization', 'CreatedByUser'];
    const params = new URLSearchParams({ $select: fields.join(','), $orderby: 'RFQNumber asc', $top: '500' });
    const response = await fetch(`${QUOTATION_COMPARISON_SERVICE_ROOT}/YY1_SuppQtnCompare?${params}`, { headers: sapAuthHeaders() });
    const data = await sapJson(response, 'Read quotation comparison RFQs');
    const needle = search.toLocaleLowerCase();
    for (const row of data?.results || []) {
      if (!row.RFQNumber) continue;
      if (fields.some(field => String(row[field] ?? '').toLocaleLowerCase().includes(needle))) results.set(row.RFQNumber, Object.fromEntries(fields.map(field => [field, row[field] ?? ''])));
      if (results.size >= 20) break;
    }
    return send(res, 200, JSON.stringify({ results: [...results.values()] }));
  } catch (error) {
    console.error('Quotation comparison suggestion lookup failed:', error.message);
    return send(res, 502, JSON.stringify({ error: 'Could not load RFQ suggestions from SAP.' }));
  }
}

async function getQuotationComparison(req, res, url) {
  if (req.method !== 'GET') return send(res, 405, JSON.stringify({ error: 'GET is required.' }));
  let supplierContext = Boolean(req.headers['x-supplier-access-token']) || url.searchParams.has('token');
  try { supplierContext ||= new URL(req.headers.referer).searchParams.has('token'); } catch { /* No referring page. */ }
  if (supplierContext) return send(res, 403, JSON.stringify({ error: 'Quotation Comparison is available in Company View.' }));
  const rfqNumber = (url.searchParams.get('rfqNumber') || '').trim();
  if (!/^\d{1,10}$/.test(rfqNumber)) return send(res, 400, JSON.stringify({ error: 'Enter a valid RFQ number.' }));
  if (!SAP_USERNAME || !SAP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'SAP credentials are missing.' }));
  try {
    const fields = ['RFQNumber','Supplier','SupplierName','SupplierQuotation','SupplierQuotationItem','Material','MaterialDescription','QuotationQuantity','QuotationQuantityUnit','QuotedRate','QuotedAmount','QuotedPFCharges','QuotInstallationSoftwareCharge','QuotedFreight','QuotedInsurance','NegotiatedRate','NegotiatedAmount','NegotiatedPFCharges','NegoInstallationSoftwareCharge','NegotiatedFreight','NegotiatedInsurance','RFQDescription','PurchasingDocumentCategory','CompanyCode','PurchasingOrganization','CreatedByUser'];
    const filter = `RFQNumber eq '${rfqNumber}'`;
    const params = new URLSearchParams({ $filter: filter, $select: fields.join(','), $orderby: 'Supplier,SupplierQuotation,SupplierQuotationItem', $top: '1000' });
    const endpoint = `${QUOTATION_COMPARISON_SERVICE_ROOT}/YY1_SuppQtnCompare`;
    const rows = [];
    const visited = new Set();
    let next = `?${params}`;
    while (next) {
      if (visited.has(next)) throw new Error('SAP repeated a quotation comparison page.');
      visited.add(next);
      const data = await sapJson(await fetch(endpoint + next, { headers: sapAuthHeaders() }), 'Read quotation comparison');
      rows.push(...(data?.results || []));
      next = data?.__next ? new URL(data.__next, endpoint + next).search : '';
    }
    const unnamedRows = rows.filter(row => row.Supplier && !row.SupplierName?.trim());
    if (unnamedRows.length) {
      try {
        const bidderParams = new URLSearchParams({
          $filter: `RequestForQuotation eq '${rfqNumber}'`,
          $select: 'Supplier,SupplierName'
        });
        const bidders = await readSapCollection(RFQ_SERVICE_ROOT, 'RFQ_Bidder', `?${bidderParams}`);
        const names = new Map(bidders.filter(row => row.SupplierName?.trim())
          .map(row => [row.Supplier, row.SupplierName.trim()]));
        for (const row of unnamedRows) row.SupplierName = names.get(row.Supplier) || '';
      } catch (error) {
        console.error('Quotation comparison bidder lookup failed:', error.message);
      }
    }
    return send(res, 200, JSON.stringify({ results: rows }));
  } catch (error) {
    console.error('Quotation comparison lookup failed:', error.message);
    return send(res, 502, JSON.stringify({ error: 'Could not load quotation comparison data from SAP.' }));
  }
}

async function readQuotationSap(url, operation) {
  for (const timeout of [6000, 4000]) {
    try {
      return await sapJson(await fetch(url, {
        headers: sapAuthHeaders(), signal: AbortSignal.timeout(timeout)
      }), operation);
    } catch (error) {
      const code = error.cause?.code || error.code;
      const timedOut = error.name === 'TimeoutError';
      if (timeout === 6000 && (timedOut || ['UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN'].includes(code))) continue;
      throw error;
    }
  }
}

async function readQuotationCollection(entity, params, root = QTN_PROCESS_SERVICE_ROOT) {
  const endpoint = `${root}/${entity}`;
  const results = [];
  const visited = new Set();
  let query = `?${params}`;
  while (query) {
    if (visited.has(query)) throw new Error('SAP repeated a quotation page.');
    visited.add(query);
    const data = await readQuotationSap(endpoint + query, 'Read SAP supplier quotations');
    results.push(...(data?.results || (data ? [data] : [])));
    query = data?.__next ? new URL(data.__next, endpoint + query).search : '';
  }
  return results;
}

async function readQuotationHeaders(supplierNumber, rfqNumber = '', quotationNumber = '', status = '') {
  const fields = { Supplier: supplierNumber, RequestForQuotation: rfqNumber, SupplierQuotation: quotationNumber, QTNLifecycleStatus: status };
  const filter = Object.entries(fields).filter(([, value]) => value)
    .map(([field, value]) => `${field} eq '${value.replace(/'/g, "''")}'`).join(' and ');
  const select = 'SupplierQuotation,Supplier,RequestForQuotation,DocumentCurrency,CreationDate,QuotationSubmissionDate,QuotationLatestSubmissionDate,BindingPeriodValidityEndDate,QTNLifecycleStatus,PaymentTerms,IncotermsClassification,IncotermsTransferLocation';
  const params = new URLSearchParams({ $select: select });
  if (filter) params.set('$filter', filter);
  const rows = await readQuotationCollection('A_SupplierQuotation', params);
  return rows.filter(row => Object.entries(fields).every(([field, value]) => !value || String(row[field] || '') === value));
}

function quotationCboDate(value) {
  return value ? rfqDateEdmValue(rfqDateIso(value)) : null;
}

const activeCompanyQuotationSaves = new Set();

const companyQuotationItemKey = number => String(number ?? '').replace(/^0+(?=\d)/, '');
const isLatestQuotationVersion = row => row.IsLatest === true || row.IsLatest === 'true';

function latestQuotationCboVersion(versions, number) {
  return versions.filter(row => String(row.SupplierQuotation || '') === number)
    .sort((first, second) => Number(second.VersionNo) - Number(first.VersionNo))[0];
}

async function readQuotationVersions(rfqNumber, supplierNumber) {
  const quote = value => value.replace(/'/g, "''");
  const filter = `RFQNumber eq '${quote(rfqNumber)}' and Supplier eq '${quote(supplierNumber)}'`;
  return readSapCollection(QUOTATION_CBO_SERVICE_ROOT, 'YY1_QUOTATIONPORTAL',
    `?$filter=${encodeURIComponent(filter)}&$select=VersionNo,IsLatest,SAP_UUID,SupplierQuotation,QuotationStatus,HeaderRemarks,${chargeFields.join(',')}`);
}

async function readQuotationCboItemDetails(version) {
  if (!SAP_UUID.test(version?.SAP_UUID || '')) return new Map();
  const rows = await readSapCollection(QUOTATION_CBO_SERVICE_ROOT, 'YY1_QUOTATIONITEM_QUOTATIONPOR',
    `?$filter=${encodeURIComponent(`SAP_PARENT_UUID eq guid'${version.SAP_UUID}'`)}&$select=SupplierQuotationItem,ItemRemarks,ScheduleLineDeliveryDate&$top=500`);
  return new Map(rows.map(item => [companyQuotationItemKey(item.SupplierQuotationItem), item]));
}

function addQuotationCboItemDetails(items, details) {
  for (const item of items) {
    const saved = details.get(companyQuotationItemKey(item.SupplierQuotationItem));
    if (!saved) continue;
    item.ItemRemarks = saved.ItemRemarks || '';
    if (Object.hasOwn(saved, 'ScheduleLineDeliveryDate')) item.CboDeliveryDate = saved.ScheduleLineDeliveryDate;
  }
}

async function syncCompanyQuotation({ savedHeader, savedItems, versionRows, existingCbo, headerRemarks, itemRemarks, charges, deliveryDate }) {
  const { RequestForQuotation: rfqNumber, SupplierQuotation: quotationNumber, QTNLifecycleStatus: status } = savedHeader;
  const nextVersion = Math.max(0, ...versionRows.map(row => Number(row.VersionNo) || 0)) + 1;
  if (!existingCbo && nextVersion > 999) throw new Error('The quotation version limit has been reached.');
  const versionNo = existingCbo?.VersionNo || String(nextVersion).padStart(3, '0');
  const cboEntity = 'YY1_QUOTATIONPORTAL';
  const cboRoot = QUOTATION_CBO_SERVICE_ROOT;
  const csrfCbo = await getCsrf(cboEntity, cboRoot);
  const cboHeaders = { ...sapAuthHeaders(), 'X-CSRF-Token': csrfCbo.token, ...(csrfCbo.cookies ? { Cookie: csrfCbo.cookies } : {}), Accept: 'application/json', 'Content-Type': 'application/json' };
  const cboKey = uuid => `guid'${uuid}'`;
  const cboWrite = async (path, method, data, operation) => {
    const response = await fetch(`${cboRoot}/${path}`, {
      method, headers: method === 'PATCH' ? { ...cboHeaders, 'If-Match': '*' } : cboHeaders,
      body: JSON.stringify(data), redirect: 'manual'
    });
    return { data: await sapJson(response, operation), location: response.headers.get('location') };
  };
  const cboHeader = {
    SAP_Description: `RFQ ${rfqNumber} quotation ${quotationNumber}`.slice(0, 80),
    RFQNumber: savedHeader.RequestForQuotation,
    SupplierQuotation: savedHeader.SupplierQuotation,
    Supplier: savedHeader.Supplier,
    VersionNo: versionNo,
    QuotationStatus: status,
    IsLatest: false,
    QuotationSubmissionDate: quotationCboDate(savedHeader.QuotationSubmissionDate),
    BindingPeriodValidityEndDate: quotationCboDate(savedHeader.BindingPeriodValidityEndDate),
    DocumentCurrency: savedHeader.DocumentCurrency || '',
    PaymentTerms: savedHeader.PaymentTerms || '',
    IncotermsClassification: savedHeader.IncotermsClassification || '',
    IncotermsLocation1: savedHeader.IncotermsLocation1 || savedHeader.IncotermsTransferLocation || '',
    HeaderRemarks: headerRemarks,
    ...charges
  };
  let parentUuid = existingCbo?.SAP_UUID;
  if (existingCbo && !SAP_UUID.test(parentUuid || '')) throw new Error('SAP returned an invalid quotation CBO header UUID.');
  if (parentUuid) {
    await cboWrite(`${cboEntity}(${cboKey(parentUuid)})`, 'PATCH', cboHeader, 'Update quotation CBO header');
  } else {
    const created = await cboWrite(cboEntity, 'POST', cboHeader, 'Create quotation CBO header');
    parentUuid = created.data.SAP_UUID || created.location?.match(/guid'([\da-f-]{36})'/i)?.[1];
  }
  if (!SAP_UUID.test(parentUuid || '')) throw new Error('Quotation CBO header was saved but its UUID was not returned.');

  const parentPath = `${cboEntity}(${cboKey(parentUuid)})`;
  const childEntity = 'YY1_QUOTATIONITEM_QUOTATIONPOR';
  const currentItems = existingCbo
    ? await readSapCollection(cboRoot, childEntity, `?$filter=${encodeURIComponent(`SAP_PARENT_UUID eq ${cboKey(parentUuid)}`)}&$select=SAP_UUID,SupplierQuotationItem,ScheduleLineDeliveryDate&$top=500`)
    : [];
  const itemResults = [];
  for (const saved of savedItems) {
    const child = compactSapPayload({
      SupplierQuotationItem: saved.SupplierQuotationItem,
      RequestForQuotationItem: saved.RequestForQuotationItem,
      Material: saved.Material,
      PurchasingDocumentItemText: saved.PurchasingDocumentItemText,
      Plant: saved.Plant,
      ScheduleLineOrderQuantity: saved.ScheduleLineOrderQuantity,
      OrderQuantityUnit: saved.OrderQuantityUnit,
      NetPriceAmount: saved.NetPriceAmount,
      NetPriceQuantity: saved.NetPriceQuantity,
      DocumentCurrency: saved.DocumentCurrency || cboHeader.DocumentCurrency
    });
    child.ItemRemarks = itemRemarks(saved);
    const current = currentItems.find(row => companyQuotationItemKey(row.SupplierQuotationItem) === companyQuotationItemKey(saved.SupplierQuotationItem));
    const requestedDate = deliveryDate(saved, current);
    const day = requestedDate === undefined ? saved.ScheduleLineDeliveryDate : requestedDate;
    if (day !== undefined) child.ScheduleLineDeliveryDate = quotationCboDate(day);
    if (current) {
      if (!SAP_UUID.test(current.SAP_UUID || '')) throw new Error('SAP returned an invalid quotation CBO item UUID.');
      await cboWrite(`${childEntity}(${cboKey(current.SAP_UUID)})`, 'PATCH', child, `Update quotation CBO item ${saved.SupplierQuotationItem}`);
    } else {
      await cboWrite(`${parentPath}/to_QuotationItem`, 'POST', child, `Create quotation CBO item ${saved.SupplierQuotationItem}`);
    }
    itemResults.push({ item: saved.SupplierQuotationItem, price: saved.NetPriceAmount ?? '', currency: child.DocumentCurrency || '' });
  }
  for (const row of versionRows.filter(isLatestQuotationVersion)) {
    if (row.SAP_UUID !== parentUuid && SAP_UUID.test(row.SAP_UUID || '')) {
      await cboWrite(`${cboEntity}(${cboKey(row.SAP_UUID)})`, 'PATCH', { IsLatest: false }, 'Mark previous quotation version');
    }
  }
  await cboWrite(parentPath, 'PATCH', { IsLatest: true }, 'Mark synchronized quotation as latest');
  return { versionNo, itemResults };
}

async function readSupplierSubmittedQuotations(supplierNumber, quotationNumber) {
  if (!SUBMITTED_QUOTATION_SERVICE_ROOT) return readQuotationHeaders(supplierNumber, '', quotationNumber, '02');
  const quote = value => value.replace(/'/g, "''");
  let filter = `Supplier eq '${quote(supplierNumber)}'`;
  if (quotationNumber) filter += ` and SupplierQuotation eq '${quote(quotationNumber)}'`;
  const rows = await readQuotationCollection('Z_SUPPLIER_QTN_OPEN',
    new URLSearchParams({ $filter: filter }), SUBMITTED_QUOTATION_SERVICE_ROOT);
  return rows.filter(row => row.Supplier === supplierNumber &&
    (!quotationNumber || row.SupplierQuotation === quotationNumber) &&
    row.QTNLifecycleStatus === '02');
}

async function withCurrentQuotationVersions(quotations) {
  const versions = new Map();
  for (let offset = 0; offset < quotations.length; offset += 30) {
    const filter = quotations.slice(offset, offset + 30)
      .map(row => `SupplierQuotation eq '${String(row.SupplierQuotation).replace(/'/g, "''")}'`).join(' or ');
    const params = new URLSearchParams({
      $filter: `(${filter}) and IsLatest eq true`,
      $select: 'SupplierQuotation,VersionNo,IsLatest'
    });
    const rows = await readQuotationCollection('YY1_QUOTATIONPORTAL', params, QUOTATION_CBO_SERVICE_ROOT);
    for (const row of rows) {
      if (isLatestQuotationVersion(row)) versions.set(row.SupplierQuotation, row.VersionNo);
    }
  }
  return quotations.map(row => ({ ...row, VersionNo: versions.get(row.SupplierQuotation) ?? null }));
}

async function reviseSubmittedQuotation(req, res, cors, quotationNumber, supplierView = false) {
  if (!SAP_USERNAME || !SAP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'SAP credentials are missing.' }), undefined, cors);
  let saveKey;
  let patchAttempted = false;
  try {
    let supplier;
    let supplierQuotation;
    if (supplierView) {
      const token = String(req.headers['x-supplier-access-token'] || '').trim();
      if (!token) return send(res, 401, JSON.stringify({ error: 'A supplier invitation token is required.' }), undefined, cors);
      supplier = await resolveRfqSupplierByAccessToken(token);
      let results;
      try {
        results = await readSupplierSubmittedQuotations(supplier.supplierNumber, quotationNumber);
      } catch (error) {
        if (!SUBMITTED_QUOTATION_SERVICE_ROOT) throw error;
        throw new Error(`Could not read Z_SUPPLIER_QTN_OPEN. Check the SAP service URL and communication user access. ${sapConnectionError(error)}`);
      }
      if (!quotationNumber) return send(res, 200, JSON.stringify({ results: await withCurrentQuotationVersions(results) }), undefined, cors);
      [supplierQuotation] = results;
      if (!supplierQuotation) return send(res, 404, JSON.stringify({ error: 'Submitted quotation not found for this supplier.' }), undefined, cors);
    }
    if (req.method === 'GET' && !quotationNumber) {
      const results = await readQuotationHeaders('', '', '', '02');
      return send(res, 200, JSON.stringify({ results: await withCurrentQuotationVersions(results) }), undefined, cors);
    }
    const root = QTN_PROCESS_SERVICE_ROOT;
    const headerPath = `A_SupplierQuotation('${quotationNumber}')`;
    const itemCollection = `${headerPath}/to_SupplierQuotationItem`;
    const readHeader = () => readQuotationSap(`${root}/${headerPath}`, 'Read SAP quotation header');
    const readItems = () => readQuotationCollection(itemCollection, new URLSearchParams());
    if (req.method === 'PATCH') {
      const eligible = supplierQuotation || (await readQuotationHeaders('', '', quotationNumber, '02'))[0];
      if (!eligible) throw Object.assign(new Error('Only submitted quotations (status 02) can be revised.'), { statusCode: 409 });
      const key = JSON.stringify([eligible.RequestForQuotation, eligible.Supplier]);
      if (activeCompanyQuotationSaves.has(key)) throw Object.assign(new Error('This quotation is already being saved.'), { statusCode: 409 });
      activeCompanyQuotationSaves.add(key);
      saveKey = key;
    }
    const header = await readHeader();
    if (supplier && header.Supplier !== supplier.supplierNumber)
      return send(res, 404, JSON.stringify({ error: 'Submitted quotation not found for this supplier.' }), undefined, cors);
    if (header.SupplierQuotation !== quotationNumber || header.QTNLifecycleStatus !== '02') {
      throw Object.assign(new Error('Only submitted quotations (status 02) can be revised.'), { statusCode: 409 });
    }
    const items = await readItems();
    if (req.method === 'GET') {
      const versions = await readQuotationVersions(header.RequestForQuotation, header.Supplier);
      const current = versions.find(row => row.SupplierQuotation === quotationNumber && isLatestQuotationVersion(row));
      addQuotationCboItemDetails(items, await readQuotationCboItemDetails(current));
      return send(res, 200, JSON.stringify({ header: { ...header, ...quotationCharges(current), VersionNo: current?.VersionNo ?? null }, items }), undefined, cors);
    }

    let body;
    try { body = JSON.parse((await readBody(req)).toString('utf8')); }
    catch { throw Object.assign(new Error('Quotation revision must contain valid JSON.'), { statusCode: 400 }); }
    const revision = prepareSubmittedQuotationRevision(body);
    const charges = prepareQuotationCharges(body);
    const currentItems = new Map(items.map(item => [item.SupplierQuotationItem, item]));
    for (const key of revision.items.keys()) {
      if (!currentItems.has(key)) throw Object.assign(new Error(`Item ${key} does not belong to this quotation.`), { statusCode: 400 });
    }
    const versionRows = await readQuotationVersions(header.RequestForQuotation, header.Supplier);
    const versions = [...versionRows].sort((a, b) => Number(b.VersionNo) - Number(a.VersionNo));
    const newest = versions[0];
    const previous = versions.find(row => row.SupplierQuotation === quotationNumber && isLatestQuotationVersion(row))
      || versions.find(row => row.SupplierQuotation === quotationNumber && row !== newest);
    const pending = newest?.SupplierQuotation === quotationNumber && !isLatestQuotationVersion(newest) ? newest : undefined;
    if (!pending && Number(newest?.VersionNo) >= 999) throw new Error('The quotation version limit has been reached.');
    const hasStandardChanges = Object.keys(revision.header).length || [...revision.items.values()].some(data => Object.keys(data).length) || revision.itemRemarks.size;
    if (!pending && !Object.keys(charges).length && !hasStandardChanges && !revision.deliveryDates.size)
      throw Object.assign(new Error('Change a quotation field before saving.'), { statusCode: 400 });
    const remarksSource = previous || pending;
    const previousItems = await readQuotationCboItemDetails(remarksSource);
    const previousItem = item => previousItems.get(companyQuotationItemKey(item.SupplierQuotationItem));
    const hasSapChanges = Object.keys(revision.header).length || [...revision.items.values()].some(data => Object.keys(data).length);
    const token = hasSapChanges ? await getCsrf('A_SupplierQuotation', root) : null;
    const patch = async (path, data, current, operation) => {
      if (!Object.keys(data).length) return;
      patchAttempted = true;
      await sapJson(await fetch(`${root}/${path}`, {
        method: 'PATCH', redirect: 'manual', body: JSON.stringify(data),
        headers: { ...sapAuthHeaders(), 'X-CSRF-Token': token.token, ...(token.cookies ? { Cookie: token.cookies } : {}),
          'Content-Type': 'application/json', 'If-Match': current.__metadata?.etag || '*' }
      }), operation);
    };
    await patch(headerPath, revision.header, header, 'Revise SAP quotation header');
    for (const [key, data] of revision.items) {
      await patch(`A_SupplierQuotationItem(SupplierQuotation='${quotationNumber}',SupplierQuotationItem='${key}')`,
        data, currentItems.get(key), `Revise SAP quotation item ${key}`);
    }
    const [savedHeader, savedItems] = hasStandardChanges ? await Promise.all([readHeader(), readItems()]) : [header, items];
    if (savedHeader.SupplierQuotation !== quotationNumber || savedHeader.Supplier !== header.Supplier ||
        savedHeader.RequestForQuotation !== header.RequestForQuotation) throw new Error('SAP did not return the expected revised quotation.');
    const verify = (changes, saved, label) => {
      for (const [field, requested] of Object.entries(changes)) {
        const actual = saved?.[field];
        const equal = field.endsWith('Date') ? rfqDateIso(actual) === rfqDateIso(requested)
          : ['NetPriceAmount', 'NetPriceQuantity', 'ScheduleLineOrderQuantity'].includes(field)
            ? actual != null && actual !== '' && Number(actual) === Number(requested)
            : String(actual ?? '').trim() === requested.trim();
        if (!equal) throw new Error(`SAP returned a different ${field} for ${label}.`);
      }
    };
    verify(revision.header, savedHeader, 'the quotation header');
    const savedByNumber = new Map(savedItems.map(item => [item.SupplierQuotationItem, item]));
    for (const [key, changes] of revision.items) verify(changes, savedByNumber.get(key), `item ${key}`);
    const { versionNo, itemResults } = await syncCompanyQuotation({
      savedHeader, savedItems, versionRows, existingCbo: pending,
      headerRemarks: remarksSource?.HeaderRemarks || '',
      charges: { ...quotationCharges(remarksSource), ...quotationCharges(pending), ...charges },
      itemRemarks: item => revision.itemRemarks.has(companyQuotationItemKey(item.SupplierQuotationItem))
        ? revision.itemRemarks.get(companyQuotationItemKey(item.SupplierQuotationItem))
        : previousItem(item)?.ItemRemarks || '',
      deliveryDate: (item, current) => revision.deliveryDates.has(item.SupplierQuotationItem)
        ? revision.deliveryDates.get(item.SupplierQuotationItem)
        : current ? current.ScheduleLineDeliveryDate : previousItem(item)?.ScheduleLineDeliveryDate
    });
    return send(res, 200, JSON.stringify({ supplierQuotation: quotationNumber, cbo: { versionNo, itemCount: itemResults.length } }), undefined, cors);
  } catch (error) {
    const message = error.name === 'TimeoutError'
      ? 'SAP took too long to respond. Try opening the quotation again.'
      : sapConnectionError(error) || 'Quotation revision failed.';
    return send(res, error.statusCode || 502, JSON.stringify({
      error: patchAttempted ? `SAP may have saved some changes to quotation ${quotationNumber}. ${message}` : message
    }), undefined, cors);
  } finally {
    if (saveKey) activeCompanyQuotationSaves.delete(saveKey);
  }
}

async function saveQuotationFromRfq(req, res, cors, supplierView = false) {
  if (!SAP_USERNAME || !SAP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'SAP credentials are missing.' }), undefined, cors);
  let body;
  try {
    body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
  } catch { return send(res, 400, JSON.stringify({ error: 'Quotation must contain a valid JSON object.' }), undefined, cors); }
  let saveKey;
  let quotationNumber;
  try {
    const rfqNumber = String(body.RFQNumber || '').trim();
    let supplierNumber = String(body.Supplier || '').trim();
    if (supplierView) {
      const token = String(req.headers['x-supplier-access-token'] || '').trim();
      if (!token) throw Object.assign(new Error('A supplier invitation token is required.'), { statusCode: 401 });
      const supplier = await resolveRfqSupplierByAccessToken(token);
      if (supplier.rfqNumber && supplier.rfqNumber !== rfqNumber)
        throw Object.assign(new Error('This invitation is for a different RFQ.'), { statusCode: 403 });
      supplierNumber = supplier.supplierNumber;
    }
    const requestedQuotation = supplierView ? String(body.SupplierQuotation || '').trim() : '';
    if ((requestedQuotation || req.method === 'PATCH') && !/^\d{1,10}$/.test(requestedQuotation))
      throw Object.assign(new Error('Invalid SAP supplier quotation number.'), { statusCode: 400 });
    if (!rfqNumber || rfqNumber.length > 10 || !supplierNumber || supplierNumber.length > 10) throw Object.assign(new Error('Select a valid RFQ and supplier.'), { statusCode: 400 });
    const [rfq] = await readSapCollection(RFQ_SERVICE_ROOT, 'RFQ_Header', `?$filter=${encodeURIComponent(`RequestForQuotation eq '${rfqNumber.replace(/'/g, "''")}'`)}&$select=RequestForQuotation,QuotationDeadline,DocumentCurrency&$top=1`);
    if (!rfq) throw Object.assign(new Error('The selected RFQ could not be found.'), { statusCode: 404 });
    const bidderFilter = `RequestForQuotation eq '${rfqNumber.replace(/'/g, "''")}' and Supplier eq '${supplierNumber.replace(/'/g, "''")}'`;
    if (!(await readSapCollection(RFQ_SERVICE_ROOT, 'RFQ_Bidder', `?$filter=${encodeURIComponent(bidderFilter)}&$top=1`)).length) throw Object.assign(new Error('The supplier is not assigned to this RFQ.'), { statusCode: 403 });
    const { header, charges, submissionDate } = prepareQuotation({ ...body, RFQNumber: rfqNumber }, { invitationId: '', rfqHeader: rfq });
    if (!requestedQuotation && !submissionDate) throw Object.assign(new Error('Select a valid quotation submission date.'), { statusCode: 400 });
    if (!requestedQuotation && rfq.QuotationDeadline && submissionDate >= rfqDateIso(rfq.QuotationDeadline))
      throw Object.assign(new Error('Quotation submission date must be before the RFQ deadline.'), { statusCode: 400 });
    const key = JSON.stringify([rfqNumber, supplierNumber]);
    if (activeCompanyQuotationSaves.has(key)) throw Object.assign(new Error('This quotation is already being saved.'), { statusCode: 409 });
    activeCompanyQuotationSaves.add(key);
    saveKey = key;
    const quoteValue = value => String(value || '').replace(/'/g, "''");
    const versionRows = await readQuotationVersions(rfqNumber, supplierNumber);
    const existingRows = await readQuotationHeaders(supplierNumber, rfqNumber, requestedQuotation);
    const existing = existingRows[0];
    if (requestedQuotation && !existing)
      throw Object.assign(new Error('The saved SAP quotation does not belong to this supplier and RFQ.'), { statusCode: 403 });
    const existingCbo = existing && latestQuotationCboVersion(versionRows, existing.SupplierQuotation);
    const completed = existingCbo && isLatestQuotationVersion(existingCbo);
    if (requestedQuotation) {
      const pendingSubmission = existing.QTNLifecycleStatus === '02' && body.Status === '02' &&
        (!completed || existingCbo.QuotationStatus === '01');
      if (existing.QTNLifecycleStatus !== '01' && !pendingSubmission)
        throw Object.assign(new Error('Only quotations In Preparation can be revised.'), { statusCode: 409 });
    } else if (existing && (existingRows.length !== 1 ||
        rfqDateIso(existing.QuotationSubmissionDate) !== submissionDate ||
        !['01', '02'].includes(existing.QTNLifecycleStatus) ||
        (existing.QTNLifecycleStatus === '02' && body.Status !== '02') || completed)) {
      throw Object.assign(new Error('A quotation already exists for this supplier and RFQ.'), { statusCode: 409 });
    }
    quotationNumber = existing?.SupplierQuotation || '';
    if (supplierView && !quotationNumber) {
      const open = await readSapCollection(RFQ_SERVICE_ROOT, 'Bidderwise_Open_RFQ',
        `?$filter=${encodeURIComponent(bidderFilter)}&$select=Supplier,RequestForQuotation&$top=1`);
      if (!open.some(row => row.Supplier === supplierNumber && row.RequestForQuotation === rfqNumber))
        throw Object.assign(new Error('This RFQ is no longer open for quotation by this supplier.'), { statusCode: 409 });
    }
    const csrf = await getCsrf('A_SupplierQuotation', QTN_PROCESS_SERVICE_ROOT);
    const writeHeaders = { ...sapAuthHeaders(), 'X-CSRF-Token': csrf.token, ...(csrf.cookies ? { Cookie: csrf.cookies } : {}), Accept: 'application/json', 'Content-Type': 'application/json' };
    if (!quotationNumber) {
      const createUrl = new URL(`${QTN_PROCESS_SERVICE_ROOT}/CreateFromRFQ`);
      createUrl.searchParams.set('QuotationSubmissionDate', `datetime'${submissionDate}T00:00:00'`);
      createUrl.searchParams.set('Supplier', `'${quoteValue(supplierNumber)}'`);
      createUrl.searchParams.set('RequestForQuotation', `'${quoteValue(rfqNumber)}'`);
      const response = await fetch(createUrl, { method: 'POST', headers: writeHeaders, redirect: 'manual' });
      quotationNumber = extractSupplierQuotation(await sapJson(response, 'Create SAP supplier quotation from RFQ'));
      const location = response.headers.get('location') || response.headers.get('content-location') || '';
      quotationNumber ||= location.match(/A_SupplierQuotation\('([^']+)'\)/)?.[1] || location.match(/SupplierQuotation='([^']+)'/)?.[1];
      if (!quotationNumber) {
        const matches = await readQuotationHeaders(supplierNumber, rfqNumber);
        if (matches.length === 1) quotationNumber = String(matches[0].SupplierQuotation || '');
      }
      if (!quotationNumber) throw new Error('SAP created the quotation, but did not return its number.');
    }

    const standardHeader = `A_SupplierQuotation('${quoteValue(quotationNumber)}')`;
    const standardItems = `${standardHeader}/to_SupplierQuotationItem`;
    const standardRoot = QTN_PROCESS_SERVICE_ROOT;
    const patchHeaders = { ...writeHeaders, 'If-Match': '*' };
    const itemKey = companyQuotationItemKey;
    const inputs = new Map((body.Items || []).map(item => [itemKey(item.RFQItem), item]));
    const alreadySubmitted = existing?.QTNLifecycleStatus === '02';
    if (!alreadySubmitted) {
      const headerPatch = compactSapPayload({
        PaymentTerms: header.PaymentTerms,
        IncotermsClassification: header.FreightIncoterms,
        IncotermsTransferLocation: header.SupplyLocation,
        BindingPeriodValidityEndDate: header.QuotationValidTill
      });
      if (Object.keys(headerPatch).length) {
        await sapJson(await fetch(`${standardRoot}/${standardHeader}`, { method: 'PATCH', headers: patchHeaders, body: JSON.stringify(headerPatch), redirect: 'manual' }), 'Update SAP supplier quotation header');
      }
      const createdItems = await readQuotationCollection(standardItems, new URLSearchParams({ $select: 'SupplierQuotationItem,RequestForQuotationItem,ScheduleLineOrderQuantity' }));
      for (const [key, item] of inputs) {
        const target = createdItems.find(row => itemKey(row.RequestForQuotationItem || row.SupplierQuotationItem) === key);
        if (!target?.SupplierQuotationItem) throw new Error(`SAP quotation is missing RFQ item ${item.RFQItem}.`);
        const path = `A_SupplierQuotationItem(SupplierQuotation='${quoteValue(quotationNumber)}',SupplierQuotationItem='${quoteValue(target.SupplierQuotationItem)}')`;
        const patch = compactSapPayload({
          NetPriceAmount: item.Price === '' || item.Price == null ? undefined : Number(item.Price).toFixed(2),
          NetPriceQuantity: item.Price === '' || item.Price == null ? undefined : '1',
          ScheduleLineOrderQuantity: item.QuotedQuantity === '' || item.QuotedQuantity == null ||
            (target.ScheduleLineOrderQuantity != null && Number(target.ScheduleLineOrderQuantity) === Number(item.QuotedQuantity))
            ? undefined : String(item.QuotedQuantity)
        });
        if (Object.keys(patch).length) {
          await sapJson(await fetch(`${standardRoot}/${path}`, { method: 'PATCH', headers: patchHeaders, body: JSON.stringify(patch), redirect: 'manual' }), `Update SAP quotation item ${target.SupplierQuotationItem}`);
        }
      }
    }

    const savedItems = await readQuotationCollection(standardItems, new URLSearchParams());
    const savedByRfqItem = new Map(savedItems.map(item => [itemKey(item.RequestForQuotationItem || item.SupplierQuotationItem), item]));
    for (const [key, item] of inputs) {
      const saved = savedByRfqItem.get(key);
      if (!saved || (item.Price !== '' && item.Price != null && Number(saved.NetPriceAmount) !== Number(item.Price)) ||
          (item.QuotedQuantity !== '' && item.QuotedQuantity != null && Number(saved.ScheduleLineOrderQuantity) !== Number(item.QuotedQuantity))) {
        throw new Error(`Saved SAP values for RFQ item ${item.RFQItem} differ from the requested quotation.`);
      }
    }
    if (body.Status === '02' && !alreadySubmitted) {
      const submitUrl = new URL(`${standardRoot}/Submit`);
      submitUrl.searchParams.set('SupplierQuotation', `'${quoteValue(quotationNumber)}'`);
      await sapJson(await fetch(submitUrl, { method: 'POST', headers: writeHeaders, redirect: 'manual' }), 'Submit SAP supplier quotation');
    }
    const savedHeader = await sapJson(await fetch(`${standardRoot}/${standardHeader}`, { headers: sapAuthHeaders() }), 'Read saved SAP quotation header');
    if (savedHeader.SupplierQuotation !== quotationNumber || savedHeader.RequestForQuotation !== rfqNumber || savedHeader.Supplier !== supplierNumber) {
      throw new Error('SAP did not return the expected saved quotation header.');
    }
    const status = String(savedHeader.QTNLifecycleStatus || '01');
    if (body.Status === '02' && status !== '02') throw new Error(`SAP returned quotation status ${status} after submission.`);

    const { versionNo, itemResults } = await syncCompanyQuotation({
      savedHeader: { ...savedHeader, QTNLifecycleStatus: status }, savedItems, versionRows, existingCbo,
      headerRemarks: header.HeaderRemarks,
      charges: { ...quotationCharges(existingCbo || undefined), ...charges },
      itemRemarks: item => String(inputs.get(itemKey(item.RequestForQuotationItem || item.SupplierQuotationItem))?.SpecialConditions || ''),
      deliveryDate: (item, current) => {
        const input = inputs.get(itemKey(item.RequestForQuotationItem || item.SupplierQuotationItem));
        return input && Object.hasOwn(input, 'DeliveryDate') ? input.DeliveryDate : current?.ScheduleLineDeliveryDate;
      }
    });
    return send(res, 200, JSON.stringify({ success: true, status, supplierQuotation: quotationNumber, itemResults, cbo: { versionNo, itemCount: itemResults.length } }), undefined, cors);
  } catch (error) {
    console.error('Quotation save from RFQ failed:', error.message);
    const message = error.message || 'Quotation could not be saved.';
    return send(res, error.statusCode || 502, JSON.stringify({
      error: quotationNumber ? `SAP quotation ${quotationNumber} exists. Save did not finish. ${message}` : message,
      supplierQuotation: quotationNumber || undefined
    }), undefined, cors);
  } finally {
    if (saveKey) activeCompanyQuotationSaves.delete(saveKey);
  }
}


async function resolveRfqSupplierByAccessToken(accessToken) {
  if (RFQ_INVITATION_TOKEN.test(accessToken)) {
    const items = await readSapCollection(RFQ_PORTAL_SERVICE_ROOT, 'YY1_ITEMNODE_RFQ_PORTAL',
      `?$filter=${encodeURIComponent(`AccessToken eq '${accessToken}'`)}&$select=SAP_UUID,Supplier,SupplierName,SupplierEmail,RFQNumber,AccessToken&$top=2`);
    const item = items[0];
    const supplierNumber = String(item?.Supplier || '').trim();
    const rfqNumber = String(item?.RFQNumber || '').trim();
    if (items.length !== 1 || item.AccessToken !== accessToken || !SAP_UUID.test(item.SAP_UUID) || !supplierNumber || !rfqNumber)
      throw Object.assign(new Error('The supplier invitation token is invalid.'), { statusCode: 401 });
    openedRfqInvitationTokens.add(accessToken);
    return { invitationId: item.SAP_UUID, supplierNumber, rfqNumber, supplierName: String(item.SupplierName || '').trim(), supplierEmail: String(item.SupplierEmail || '').trim(), supplierOnboarded: false };
  }
  const parent = await getSupplierByAccessToken(accessToken);
  if (!parent?.SAP_UUID) throw Object.assign(new Error('The supplier invitation token is invalid.'), { statusCode: 401 });
  const filter = `SAP_PARENT_UUID eq guid'${String(parent.SAP_UUID).toLowerCase()}'`;
  const records = await readSapCollection(SERVICE_ROOT, 'YY1_SAPCREATION_SUPPLIER_ONBOA', `?$filter=${encodeURIComponent(filter)}&$select=SupplierNumber,BPNumber&$top=10`);
  const supplierNumber = String(records.find(record => record.SupplierNumber)?.SupplierNumber || records.find(record => record.BPNumber)?.BPNumber || '').trim();
  if (!supplierNumber) throw Object.assign(new Error('This supplier invitation is not linked to an SAP supplier number yet.'), { statusCode: 409 });
  return { invitationId: parent.SAP_UUID, supplierNumber, supplierName: String(parent.SupplierName || '').trim(), supplierEmail: String(parent.SupplierEmail || '').trim(), supplierOnboarded: true };
}

function rfqEmailDateTime(date) {
  const pad = value => String(value).padStart(2, '0');
  const dateMilliseconds = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return {
    LastEmailSentOnDate: `/Date(${dateMilliseconds})/`,
    LastEmailSentatTime: `PT${pad(date.getHours())}H${pad(date.getMinutes())}M${pad(date.getSeconds())}S`
  };
}

function rfqDateIso(value) {
  if (!value) return '';
  const match = typeof value === 'string' && value.match(/^\/Date\((-?\d+)/);
  const date = match ? new Date(Number(match[1])) : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('SAP returned an invalid RFQ quotation deadline.');
  return date.toISOString().slice(0, 10);
}

function rfqDateEdmValue(value) {
  const [year, month, day] = value.split('-').map(Number);
  return `/Date(${Date.UTC(year, month - 1, day)})/`;
}

async function findRfqPortalParents(rfqNumber) {
  const quote = value => String(value).replace(/'/g, "''");
  return readSapCollection(
    RFQ_PORTAL_SERVICE_ROOT,
    'YY1_RFQ_PORTAL',
    `?$filter=${encodeURIComponent(`RFQNumber eq '${quote(rfqNumber)}'`)}&$select=SAP_UUID,RFQNumber,Addtionalspecification&$top=100`
  );
}

async function findExistingRfqNumbers(rfqNumbers) {
  const existing = [];
  for (const rfqNumber of rfqNumbers) {
    const parents = await findRfqPortalParents(rfqNumber);
    if (parents.length) existing.push(rfqNumber);
  }
  return existing;
}

function rfqEmailSentAt(details) {
  const dateMatch = typeof details.LastEmailSentOnDate === 'string' && details.LastEmailSentOnDate.match(/^\/Date\((-?\d+)/);
  const date = dateMatch ? Number(dateMatch[1]) : Date.parse(details.LastEmailSentOnDate);
  const timeMatch = String(details.LastEmailSentatTime || '').match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  const timeSeconds = timeMatch
    ? Number(timeMatch[1] || 0) * 3600 + Number(timeMatch[2] || 0) * 60 + Number(timeMatch[3] || 0)
    : 0;
  return Number.isNaN(date) ? 0 : date + timeSeconds * 1000;
}

async function findRfqEmailDetails(rfqNumbers) {
  const statuses = Object.fromEntries(rfqNumbers.map(rfqNumber => [
    rfqNumber,
    { emailSend: 'No', emailDate: '', emailTime: '' }
  ]));
  const quote = value => String(value).replace(/'/g, "''");
  const rfqFilter = rfqNumbers.map(rfqNumber => `RFQNumber eq '${quote(rfqNumber)}'`).join(' or ');
  const parents = await readSapCollection(
    RFQ_PORTAL_SERVICE_ROOT,
    'YY1_RFQ_PORTAL',
    `?$filter=${encodeURIComponent(rfqFilter)}&$select=SAP_UUID,RFQNumber,Addtionalspecification&$top=5000`
  );
  const specifications = Object.fromEntries(rfqNumbers.map(number => [number, '']));
  const uuidToRfq = new Map();
  for (const parent of parents) {
    const rfqNumber = String(parent.RFQNumber || '').trim();
    const parentUuid = String(parent.SAP_UUID || '');
    if (Object.hasOwn(statuses, rfqNumber) && SAP_UUID.test(parentUuid)) {
      uuidToRfq.set(parentUuid.toLowerCase(), rfqNumber);
      specifications[rfqNumber] = parent.Addtionalspecification || '';
    }
  }

  const parentUuids = [...uuidToRfq.keys()];
  const emailDetails = [];
  for (let offset = 0; offset < parentUuids.length; offset += 50) {
    const parentFilter = parentUuids.slice(offset, offset + 50)
      .map(parentUuid => `SAP_PARENT_UUID eq guid'${parentUuid}'`)
      .join(' or ');
    emailDetails.push(...await readSapCollection(
      RFQ_PORTAL_SERVICE_ROOT,
      'YY1_ITEMNODE_RFQ_PORTAL',
      `?$filter=${encodeURIComponent(`(${parentFilter}) and EmailSent eq 'Yes'`)}&$select=SAP_PARENT_UUID,EmailSent,LastEmailSentOnDate,LastEmailSentatTime&$orderby=LastEmailSentOnDate desc,LastEmailSentatTime desc&$top=1000`
    ));
  }

  const latestSentAt = new Map();
  for (const details of emailDetails) {
    if (String(details.EmailSent || '').trim().toLowerCase() !== 'yes') continue;
    const rfqNumber = uuidToRfq.get(String(details.SAP_PARENT_UUID || '').toLowerCase());
    if (!rfqNumber) continue;
    const sentAt = rfqEmailSentAt(details);
    if (latestSentAt.has(rfqNumber) && latestSentAt.get(rfqNumber) > sentAt) continue;
    latestSentAt.set(rfqNumber, sentAt);
    statuses[rfqNumber] = {
      emailSend: 'Yes',
      emailDate: details.LastEmailSentOnDate || '',
      emailTime: details.LastEmailSentatTime || ''
    };
  }
  return { statuses, specifications };
}

async function findRfqEmailSuppliers(accessToken = '') {
  const records = await readSapCollection(
    RFQ_PORTAL_SERVICE_ROOT,
    'YY1_ITEMNODE_RFQ_PORTAL',
    `?$select=RFQNumber,Supplier,SupplierName,SupplierEmail,AccessToken,EmailSent,LastEmailSentOnDate,LastEmailSentatTime&$orderby=LastEmailSentOnDate desc,LastEmailSentatTime desc&$top=5000`
  );
  return records.filter(record => String(record.EmailSent || '').trim().toLowerCase() === 'yes'
    && openedRfqInvitationTokens.has(String(record.AccessToken || '').trim())
    && (!accessToken || String(record.AccessToken || '').trim() === accessToken));
}

async function prepareRfqInvitationCboData(rfqNumber, supplierNumber, supplier, resend) {
  const quote = value => value.replace(/'/g, "''");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(supplier.email || '').trim()))
    throw Object.assign(new Error(`Supplier ${supplierNumber} does not have a valid email address in the RFQ bidder or onboarding record.`), { statusCode: 409 });
  if (supplier.email.length > 100)
    throw Object.assign(new Error(`Supplier ${supplierNumber}'s email exceeds the 100-character limit of the RFQ portal CBO.`), { statusCode: 409 });
  const headerFilter = `RequestForQuotation eq '${quote(rfqNumber)}'`;
  const [rfqHeaders, parents] = await Promise.all([
    readSapCollection(RFQ_SERVICE_ROOT, 'RFQ_Header', `?$filter=${encodeURIComponent(headerFilter)}&$select=RequestForQuotation,QuotationDeadline,DocumentCurrency&$top=1`),
    findRfqPortalParents(rfqNumber)
  ]);
  if (!rfqHeaders.length) throw new Error('The RFQ header could not be found in SAP.');
  if (parents.length > 1) throw new Error(`SAP returned multiple CBO headers for RFQ ${rfqNumber}. Resolve duplicates before sending invitations.`);

  const dueDate = rfqDateIso(rfqHeaders[0].QuotationDeadline);
  const csrf = await getCsrf('YY1_RFQ_PORTAL', RFQ_PORTAL_SERVICE_ROOT);
  const headers = { ...sapAuthHeaders(), 'X-CSRF-Token': csrf.token, ...(csrf.cookies ? { Cookie: csrf.cookies } : {}), 'Content-Type': 'application/json' };
  let parentUuid = parents[0]?.SAP_UUID;
  if (!parents.length) {
    const parentData = { RFQNumber: rfqNumber };
    if (dueDate) parentData.RFQdueDate = rfqDateEdmValue(dueDate);
    const currency = String(rfqHeaders[0].DocumentCurrency || '').trim();
    if (currency) parentData.Currency = currency;
    const response = await fetch(`${RFQ_PORTAL_SERVICE_ROOT}/YY1_RFQ_PORTAL`, {
      method: 'POST', headers, body: JSON.stringify(parentData)
    });
    const parent = await sapJson(response, 'Create RFQ CBO header');
    parentUuid = parent.SAP_UUID || response.headers.get('location')?.match(/guid'([0-9a-f-]{36})'/i)?.[1];
  }
  if (!SAP_UUID.test(parentUuid)) throw new Error('SAP did not return a valid RFQ CBO header UUID.');

  const supplierMatch = `Supplier eq '${quote(supplierNumber)}'`;
  const identityFilter = supplier.token ? `(${supplierMatch} or AccessToken eq '${supplier.token}')` : supplierMatch;
  const supplierFilter = `SAP_PARENT_UUID eq guid'${parentUuid.toLowerCase()}' and ${identityFilter}`;
  const items = await readSapCollection(RFQ_PORTAL_SERVICE_ROOT, 'YY1_ITEMNODE_RFQ_PORTAL',
    `?$filter=${encodeURIComponent(supplierFilter)}&$select=SAP_UUID,Supplier,SupplierName,RFQNumber,SupplierEmail,AccessToken,EmailSent&$top=2`);
  if (items.some(item => String(item.Supplier || '').trim() !== supplierNumber))
    throw Object.assign(new Error('This access token is already assigned to a different supplier.'), { statusCode: 409 });
  if (items.length > 1)
    throw Object.assign(new Error('SAP returned multiple invitation records for this RFQ and supplier.'), { statusCode: 409 });
  const existing = items[0];
  if (existing && !SAP_UUID.test(existing.SAP_UUID)) throw new Error('SAP returned an invalid CBO UUID for the supplier record.');
  if (!resend && String(existing?.EmailSent || '').trim().toLowerCase() === 'yes')
    throw Object.assign(new Error('An invitation was already sent to this supplier. Confirm before resending the invitation.'), { statusCode: 409 });

  const parent = parents[0];
  const invitation = { parentUuid, parent, headers, dueDate };

  const existingToken = existing?.AccessToken || '';
  const token = supplier.token || (RFQ_INVITATION_TOKEN.test(existingToken) ? existingToken : `rfq_${randomBytes(32).toString('hex')}`);
  const data = {
    Supplier: supplierNumber,
    SupplierName: supplier.name.slice(0, 50),
    RFQNumber: rfqNumber,
    SupplierEmail: supplier.email,
    AccessToken: token
  };
  const itemUrl = uuid => `${RFQ_PORTAL_SERVICE_ROOT}/YY1_ITEMNODE_RFQ_PORTAL(guid'${uuid}')`;
  if (existing) {
    if (Object.entries(data).some(([field, value]) => (existing[field] ?? '') !== value)) {
      const response = await fetch(itemUrl(existing.SAP_UUID), {
        method: 'PATCH',
        headers: { ...headers, 'If-Match': existing.__metadata?.etag || '*' },
        body: JSON.stringify(data)
      });
      await sapJson(response, 'Update RFQ supplier record');
    }
    return { ...invitation, itemUrl: itemUrl(existing.SAP_UUID), token };
  }

  const response = await fetch(`${RFQ_PORTAL_SERVICE_ROOT}/YY1_RFQ_PORTAL(guid'${parentUuid}')/to_ItemNode`, {
    method: 'POST', headers, body: JSON.stringify({ ...data, EmailSent: 'No' })
  });
  const item = await sapJson(response, 'Create RFQ supplier record');
  const itemUuid = item.SAP_UUID || response.headers.get('location')?.match(/guid'([0-9a-f-]{36})'/i)?.[1];
  if (!SAP_UUID.test(itemUuid)) throw new Error('SAP did not return a valid CBO UUID for the supplier record.');
  return { ...invitation, itemUrl: itemUrl(itemUuid), token };
}

async function saveRfqInvitationEmailDetails({ itemUrl, headers, parentUuid, parent }, specification) {
  if (specification !== undefined && specification !== (parent?.Addtionalspecification || '')) {
    const response = await fetch(`${RFQ_PORTAL_SERVICE_ROOT}/YY1_RFQ_PORTAL(guid'${parentUuid}')`, {
      method: 'PATCH',
      headers: { ...headers, 'If-Match': parent?.__metadata?.etag || '*' },
      body: JSON.stringify({ Addtionalspecification: specification })
    });
    await sapJson(response, 'Update RFQ CBO additional specification');
  }

  const response = await fetch(itemUrl, {
    method: 'PATCH',
    headers: { ...headers, 'If-Match': '*' },
    body: JSON.stringify({ EmailSent: 'Yes', ...rfqEmailDateTime(new Date()) })
  });
  await sapJson(response, 'Update RFQ invitation email details');
}

async function getQuotationHistory(res, cors, header, versionId) {
  if (versionId && !SAP_UUID.test(versionId))
    return send(res, 400, JSON.stringify({ error: 'Invalid quotation version ID.' }), undefined, cors);
  const fields = { SupplierQuotation: header.SupplierQuotation, Supplier: header.Supplier, RFQNumber: header.RequestForQuotation };
  const filter = Object.entries(fields).map(([field, value]) => `${field} eq '${String(value).replace(/'/g, "''")}'`).join(' and ');
  const rows = await readQuotationCollection('YY1_QUOTATIONPORTAL', new URLSearchParams({ $filter: filter }),
    QUOTATION_CBO_SERVICE_ROOT);
  const versions = rows.filter(row => SAP_UUID.test(row.SAP_UUID || '') &&
    Object.entries(fields).every(([field, value]) => row[field] === value))
    .sort((first, second) => Number(second.VersionNo) - Number(first.VersionNo));
  if (!versionId) return send(res, 200, JSON.stringify({ versions }), undefined, cors);

  const version = versions.find(row => row.SAP_UUID.toLowerCase() === versionId.toLowerCase());
  if (!version) return send(res, 404, JSON.stringify({ error: 'Quotation version not found.' }), undefined, cors);
  const params = new URLSearchParams({ $filter: `SAP_PARENT_UUID eq guid'${version.SAP_UUID}'` });
  const items = (await readQuotationCollection('YY1_QUOTATIONITEM_QUOTATIONPOR', params, QUOTATION_CBO_SERVICE_ROOT))
    .filter(item => String(item.SAP_PARENT_UUID || '').toLowerCase() === version.SAP_UUID.toLowerCase())
    .sort((first, second) => String(first.SupplierQuotationItem).localeCompare(String(second.SupplierQuotationItem), undefined, { numeric: true }));
  return send(res, 200, JSON.stringify({ header: version, items }), undefined, cors);
}

async function getQuotationTracking(req, res, cors, quotationNumber, options, company = false) {
  const token = String(req.headers['x-supplier-access-token'] || '').trim();
  if (!company && !token) return send(res, 401, JSON.stringify({ error: 'A supplier invitation token is required.' }), undefined, cors);
  if (!SAP_USERNAME || !SAP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'SAP credentials are missing.' }), undefined, cors);
  try {
    const supplier = company ? { supplierNumber: '' } : await resolveRfqSupplierByAccessToken(token);
    const rfqNumber = company ? '' : options.get('rfq') || '';
    const revision = !company && options.get('mode') === 'draft';
    const statusOnly = !quotationNumber && Boolean(rfqNumber);
    const scopedRfq = (revision || statusOnly) ? supplier.rfqNumber : '';
    const quotationHeaders = scopedRfq && rfqNumber && scopedRfq !== rfqNumber ? []
      : await readQuotationHeaders(supplier.supplierNumber, rfqNumber || scopedRfq, quotationNumber);
    if (statusOnly) return send(res, 200, JSON.stringify({ results: quotationHeaders }), undefined, cors);
    if (revision && !quotationNumber)
      return send(res, 200, JSON.stringify({ results: quotationHeaders.filter(row => row.QTNLifecycleStatus === '01') }), undefined, cors);
    const itemFields = 'SupplierQuotation,SupplierQuotationItem,PurchasingDocumentItemText,Material,RequestForQuotation,RequestForQuotationItem,ScheduleLineOrderQuantity,NetPriceAmount,NetPriceQuantity,NetAmount,DocumentCurrency,ScheduleLineDeliveryDate';
    if (quotationNumber) {
      const header = quotationHeaders.find(row => String(row.SupplierQuotation || '') === quotationNumber);
      if (!header) return send(res, 404, JSON.stringify({ error: 'The quotation was not found for this supplier.' }), undefined, cors);
      if (options.get('mode') === 'history')
        return await getQuotationHistory(res, cors, header, options.get('version'));
      if (revision && header.QTNLifecycleStatus !== '01')
        return send(res, 409, JSON.stringify({ error: 'Only quotations In Preparation can be revised.' }), undefined, cors);
      const params = new URLSearchParams({ $filter: `SupplierQuotation eq '${quotationNumber}'`, $select: itemFields });
      const items = await readQuotationCollection('A_SupplierQuotationItem', params);
      const quotationItems = items.filter(item => String(item.SupplierQuotation || '') === quotationNumber);
      if (revision) {
        const versions = await readQuotationVersions(header.RequestForQuotation, header.Supplier);
        const draft = latestQuotationCboVersion(versions, quotationNumber);
        if (SAP_UUID.test(draft?.SAP_UUID || '')) {
          Object.assign(header, quotationCharges(draft));
          header.VersionNo = draft.VersionNo ?? null;
          header.HeaderRemarks = draft.HeaderRemarks || '';
          addQuotationCboItemDetails(quotationItems, await readQuotationCboItemDetails(draft));
        }
      }
      return send(res, 200, JSON.stringify({ header, items: quotationItems }), undefined, cors);
    }
    const supplierNumbers = new Set(quotationHeaders.map(row => String(row.SupplierQuotation || '')));
    const itemParams = new URLSearchParams({ $select: company ? 'SupplierQuotation,SupplierQuotationItem' : itemFields });
    const items = !supplierNumbers.size ? [] : company
      ? await readQuotationCollection('A_SupplierQuotationItem', itemParams)
      : await readSapCollection(QTN_PROCESS_SERVICE_ROOT, 'A_SupplierQuotationItem', `?${itemParams}&$top=2000`);
    const itemsByQuotation = new Map();
    for (const item of items) {
      const number = String(item.SupplierQuotation || '');
      if (!supplierNumbers.has(number)) continue;
      if (!itemsByQuotation.has(number)) itemsByQuotation.set(number, []);
      itemsByQuotation.get(number).push(item);
    }
    const results = quotationHeaders.map(header => ({
      ...header,
      ...(company ? { itemCount: itemsByQuotation.get(String(header.SupplierQuotation))?.length || 0 }
        : { items: itemsByQuotation.get(String(header.SupplierQuotation)) || [] })
    }));
    return send(res, 200, JSON.stringify({ results }), undefined, cors);
  } catch (error) {
    console.error('Supplier quotation tracking failed:', error.message);
    return send(res, error.statusCode || 502, JSON.stringify({ error: error.message || 'Quotation tracking records could not be loaded from SAP.' }), undefined, cors);
  }
}

async function readSupplierRfqPage({ supplierNumber, rfqNumber }, query) {
  const quoteValue = value => String(value || '').replace(/'/g, "''");
  const url = new URL(`${RFQ_SERVICE_ROOT}/RFQ_Bidder`);
  const params = new URLSearchParams(query || '');
  const suppliedFilter = params.get('$filter');
  let bidderFilter = `Supplier eq '${quoteValue(supplierNumber)}'`;
  if (rfqNumber) bidderFilter += ` and RequestForQuotation eq '${quoteValue(rfqNumber)}'`;
  params.set('$filter', suppliedFilter ? `(${bidderFilter}) and (${suppliedFilter})` : bidderFilter);
  params.set('$select', 'RequestForQuotation,Supplier,SupplierName,PartnerFunction,PartnerCounter');
  params.set('$orderby', 'RequestForQuotation desc');
  params.set('$inlinecount', 'allpages');
  const top = Math.min(Math.max(Number(params.get('$top')) || 50, 1), 100);
  const skip = Math.min(Math.max(Number(params.get('$skip')) || 0, 0), 1000000);
  params.set('$top', String(top));
  params.set('$skip', String(skip));
  url.search = params.toString();
  const response = await fetch(url, { headers: sapAuthHeaders(), redirect: 'follow' });
  const page = await sapJson(response, 'SAP supplier RFQ lookup');
  const bidders = Array.isArray(page?.results) ? page.results : [];
  const requestNumbers = [...new Set(bidders.map(row => String(row.RequestForQuotation || '').trim()).filter(Boolean))];
  const headers = [];
  for (let index = 0; index < requestNumbers.length; index += 20) {
    const batch = requestNumbers.slice(index, index + 20);
    const filter = batch.map(number => `RequestForQuotation eq '${quoteValue(number)}'`).join(' or ');
    headers.push(...await readSapCollection(RFQ_SERVICE_ROOT, 'RFQ_Header', `?$filter=${encodeURIComponent(filter)}&$top=20`));
  }
  const byNumber = new Map(headers.map(row => [String(row.RequestForQuotation), row]));
  const results = requestNumbers.map(number => byNumber.get(number)).filter(Boolean);
  const count = Number(page?.__count || skip + bidders.length);
  return { d: { results, __count: String(count) } };
}

async function resolveRfqSupplier(rfqNumber, supplierNumber) {
  const quote = value => String(value || '').replace(/'/g, "''");
  const bidderFilter = `RequestForQuotation eq '${quote(rfqNumber)}' and Supplier eq '${quote(supplierNumber)}'`;
  const bidders = await readSapCollection(RFQ_SERVICE_ROOT, 'RFQ_Bidder', `?$filter=${encodeURIComponent(bidderFilter)}&$select=RequestForQuotation,Supplier,SupplierName,Email&$top=1`);
  if (!bidders.length) throw Object.assign(new Error('This supplier is not listed as a bidder for the selected RFQ.'), { statusCode: 409 });
  const bidderName = String(bidders[0].SupplierName || '').trim();
  const bidderEmail = String(bidders[0].Email || '').trim();
  const fallback = { email: bidderEmail, name: bidderName || supplierNumber };
  const creationFilter = `SupplierNumber eq '${quote(supplierNumber)}' or BPNumber eq '${quote(supplierNumber)}'`;
  const creations = await readSapCollection(SERVICE_ROOT, 'YY1_SAPCREATION_SUPPLIER_ONBOA', `?$filter=${encodeURIComponent(creationFilter)}&$top=50`);
  const creation = creations.find(record => record.SAP_PARENT_UUID && String(record.SupplierNumber || '').trim() === supplierNumber)
    || creations.find(record => record.SAP_PARENT_UUID && !String(record.SupplierNumber || '').trim() && String(record.BPNumber || '').trim() === supplierNumber);
  if (!creation) return fallback;
  const onboardingFilter = `SAP_UUID eq guid'${String(creation.SAP_PARENT_UUID).toLowerCase()}'`;
  const onboardings = await readSapCollection(SERVICE_ROOT, 'YY1_SUPPLIER_ONBOARDING', `?$filter=${encodeURIComponent(onboardingFilter)}&$top=1`);
  const onboarding = onboardings.find(record => String(record.SAP_UUID || '').toLowerCase() === String(creation.SAP_PARENT_UUID).toLowerCase());
  if (!onboarding) return fallback;
  const email = String(onboarding.SupplierEmail || bidderEmail).trim();
  const token = String(onboarding.AccessToken || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fallback;
  if (!/^[a-f0-9]{64}$/i.test(token))
    throw Object.assign(new Error(`Supplier ${supplierNumber} has an onboarding record but no valid Supplier Portal access token.`), { statusCode: 409 });
  return { email, token, name: bidderName || String(onboarding.SupplierName || '').trim() || supplierNumber };
}

function sapCountry(input) {
  const country = String(input || '').trim();
  if (!country || /^india$/i.test(country)) return 'IN';
  return country.length <= 3 ? country.toUpperCase() : '';
}

function sapPostalCode(input, country) {
  const postalCode = String(input || '').trim();
  if (country === 'IN') {
    if (!/^\d{6}$/.test(postalCode)) throw new Error('SAP requires a six-digit PIN code for an Indian supplier address. Correct the supplier address before retrying Finance approval.');
    return postalCode;
  }
  return postalCode.slice(0, 10);
}

function sapRegion(input) {
  const code = String(input || '').trim().toUpperCase();
  if (code.length <= 3) return code;
  const indianStates = { 'ANDHRA PRADESH':'AP', 'ARUNACHAL PRADESH':'AR', ASSAM:'AS', BIHAR:'BR', CHHATTISGARH:'CG', GOA:'GA', GUJARAT:'GJ', HARYANA:'HR', 'HIMACHAL PRADESH':'HP', JHARKHAND:'JH', KARNATAKA:'KA', KERALA:'KL', 'MADHYA PRADESH':'MP', MAHARASHTRA:'MH', MANIPUR:'MN', MEGHALAYA:'ML', MIZORAM:'MZ', NAGALAND:'NL', ODISHA:'OD', PUNJAB:'PB', RAJASTHAN:'RJ', SIKKIM:'SK', 'TAMIL NADU':'TN', TELANGANA:'TS', TRIPURA:'TR', 'UTTAR PRADESH':'UP', UTTARAKHAND:'UK', 'WEST BENGAL':'WB', DELHI:'DL' };
  return indianStates[code] || '';
}

async function postBusinessPartner(parent, general, tax, contact, bank) {
  const extId = String(parent.ID || '').trim().slice(0, 20);
  if (!extId) throw new Error('The onboarding ID is required to create a Business Partner.');
  // Validate address data before the idempotency lookup so retries cannot bypass it.
  const countryInput = String(general.Country || '').trim();
  const country = sapCountry(countryInput);
  if (!country) throw new Error(`Country "${countryInput}" is not a valid SAP country code. Enter the SAP two- or three-character country code before retrying Finance approval.`);
  const postalCode = sapPostalCode(general.PINCode, country);
  const escOData = value => String(value || '').replace(/'/g, "''");
  const existingQuery = `?$filter=${encodeURIComponent(`BusinessPartnerIDByExtSystem eq '${escOData(extId)}'`)}&$select=BusinessPartner,Supplier&$top=1`;
  const existing = await readSapCollection(BP_SERVICE_ROOT, 'A_BusinessPartner', existingQuery);
  let bpNumber = existing[0]?.BusinessPartner || '';
  let supplierNumber = existing[0]?.Supplier || '';
  if (!bpNumber) {
    const companyName = String(parent.SupplierName || '').trim();
    const region = sapRegion(general.State);
    const phone = String(contact.Mobile || '').trim().slice(0, 30);
    const payload = {
      BusinessPartnerCategory: '2',
      BusinessPartnerGrouping: 'BP02',
      OrganizationBPName1: companyName.slice(0, 40),
      OrganizationBPName2: companyName.slice(40, 80),
      SearchTerm1: companyName.slice(0, 20).toUpperCase(),
      BusinessPartnerIDByExtSystem: extId,
      YY1_Email_ID_bus: String(parent.SupplierEmail || contact.Email || '').slice(0, 150),
      to_BusinessPartnerRole: [{ BusinessPartnerRole: 'FLVN00' }, { BusinessPartnerRole: 'FLVN01' }],
      to_BusinessPartnerAddress: [{
        Country: country,
        Language: 'EN',
        CityName: String(general.City || '').slice(0, 40),
        PostalCode: postalCode,
        StreetName: String(general.Address1 || '').slice(0, 60),
        District: String(general.District || '').slice(0, 40),
        ...(region ? { Region: region } : {}),
        to_EmailAddress: parent.SupplierEmail || contact.Email ? [{ EmailAddress: String(parent.SupplierEmail || contact.Email).slice(0, 241), IsDefaultEmailAddress: true }] : [],
        to_PhoneNumber: phone ? [{ PhoneNumber: phone, IsDefaultPhoneNumber: true }] : []
      }]
    };
    if (String(tax.MSMEFlag || '') === '01' && tax.MSMEType) payload.YY1_MSMEType1_bus = String(tax.MSMEType).slice(0, 20);
    const account = String(bank.AccountNumber || '').trim();
    const ifsc = String(bank.IFSC || '').trim();
    if (account && ifsc) payload.to_BusinessPartnerBank = [{
      BankIdentification: '0001', BankCountryKey: country, BankName: String(bank.BankName || '').slice(0, 60),
      BankNumber: ifsc.slice(0, 15), BankAccount: account.slice(0, 18),
      BankAccountHolderName: String(bank.AccountHolder || parent.SupplierName || '').slice(0, 60)
    }];

    const csrf = await getCsrf('A_BusinessPartner', BP_SERVICE_ROOT);
    const response = await fetch(`${BP_SERVICE_ROOT}/A_BusinessPartner`, {
      method: 'POST',
      headers: { ...sapAuthHeaders(), 'X-CSRF-Token': csrf.token, ...(csrf.cookies ? { Cookie: csrf.cookies } : {}), 'Content-Type': 'application/json' },
      body: JSON.stringify(compactSapPayload(payload)), redirect: 'manual'
    });
    const created = await sapJson(response, 'SAP Business Partner creation');
    bpNumber = created.BusinessPartner || created.Supplier;
    supplierNumber = created.Supplier || '';
    if (!bpNumber) {
      const afterCreate = await readSapCollection(BP_SERVICE_ROOT, 'A_BusinessPartner', existingQuery);
      bpNumber = afterCreate[0]?.BusinessPartner || '';
      supplierNumber = afterCreate[0]?.Supplier || '';
    }
    if (!bpNumber) throw new Error('SAP created the Business Partner but did not return its number.');
  }
  if (!supplierNumber) supplierNumber = bpNumber;
  const createdSupplier = { bpNumber: String(bpNumber), supplierNumber: String(supplierNumber) };

  const supplierUpdates = {};
  if (tax.PAN) supplierUpdates.BusinessPartnerPanNumber = String(tax.PAN).trim().slice(0, 40);
  if (tax.GSTIN) supplierUpdates.VATRegistration = String(tax.GSTIN).trim().slice(0, 20);
  if (String(tax.MSMEFlag || '') === '01' && tax.MSMEType) supplierUpdates.YY1_MSMEType1_sup = String(tax.MSMEType).slice(0, 20);
  if (Object.keys(supplierUpdates).length) {
    const csrf = await getCsrf('A_Supplier', BP_SERVICE_ROOT);
    const response = await fetch(`${BP_SERVICE_ROOT}/A_Supplier('${encodeURIComponent(supplierNumber)}')`, {
      method: 'PATCH',
      headers: { ...sapAuthHeaders(), 'X-CSRF-Token': csrf.token, ...(csrf.cookies ? { Cookie: csrf.cookies } : {}), 'Content-Type': 'application/json', 'If-Match': '*' },
      body: JSON.stringify(supplierUpdates), redirect: 'manual'
    });
    try { await sapJson(response, 'SAP supplier tax data update'); }
    catch (error) { error.sapCreation = createdSupplier; throw error; }
  }

  const purchasingOrg = String(parent.PurchasingOrganization || '').trim().slice(0, 4);
  if (purchasingOrg) {
    try {
      const supplierPath = `${BP_SERVICE_ROOT}/A_Supplier('${encodeURIComponent(bpNumber)}')`;
      const filter = `?$filter=${encodeURIComponent(`PurchasingOrganization eq '${escOData(purchasingOrg)}'`)}&$top=1`;
      const orgs = await readSapCollection(supplierPath, 'to_SupplierPurchasingOrg', filter);
      if (!orgs.length) {
        const csrf = await getCsrf('A_Supplier', BP_SERVICE_ROOT);
        const response = await fetch(`${supplierPath}/to_SupplierPurchasingOrg`, {
          method: 'POST',
          headers: { ...sapAuthHeaders(), 'X-CSRF-Token': csrf.token, ...(csrf.cookies ? { Cookie: csrf.cookies } : {}), 'Content-Type': 'application/json' },
          body: JSON.stringify({ PurchasingOrganization: purchasingOrg }), redirect: 'manual'
        });
        await sapJson(response, 'SAP supplier purchasing organization creation');
      }
    } catch (error) { console.warn('Supplier was created, but its purchasing organization could not be added:', error.message); }
  }
  return createdSupplier;
}

async function updateOnboardingStatus(parent, status) {
  const path = `YY1_SUPPLIER_ONBOARDING(guid'${String(parent.SAP_UUID).toLowerCase()}')`;
  const csrf = await getCsrf('YY1_SUPPLIER_ONBOARDING');
  const response = await fetch(`${SERVICE_ROOT}/${path}`, {
    method: 'PATCH', headers: { ...sapAuthHeaders(), 'X-CSRF-Token': csrf.token, ...(csrf.cookies ? { Cookie: csrf.cookies } : {}), 'Content-Type': 'application/json', 'If-Match': parent.__metadata?.etag || '*' },
    body: JSON.stringify({ Status: String(status) }), redirect: 'manual'
  });
  await sapJson(response, `SAP onboarding status update to ${status}`);
  parent.Status = String(status);
}

async function upsertSapCreation(parent, result = {}, errorMessage = '') {
  const uuid = String(parent.SAP_UUID).toLowerCase();
  const supplierId = String(parent.ID || '');
  const filter = `SAP_PARENT_UUID eq guid'${uuid}' and SupplierID eq '${supplierId.replace(/'/g, "''")}'`;
  const existing = await readSapCollection(SERVICE_ROOT, 'YY1_SAPCREATION_SUPPLIER_ONBOA', `?$filter=${encodeURIComponent(filter)}&$top=1`);
  const data = { SupplierID: supplierId, BPNumber: result.bpNumber || '', SupplierNumber: result.supplierNumber || '', ErrorMessage: String(errorMessage || '').slice(0, 500) };
  const csrf = await getCsrf('YY1_SAPCREATION_SUPPLIER_ONBOA');
  const headers = { ...sapAuthHeaders(), 'X-CSRF-Token': csrf.token, ...(csrf.cookies ? { Cookie: csrf.cookies } : {}), 'Content-Type': 'application/json' };
  if (existing[0]?.SAP_UUID) {
    const path = `YY1_SAPCREATION_SUPPLIER_ONBOA(guid'${String(existing[0].SAP_UUID).toLowerCase()}')`;
    const response = await fetch(`${SERVICE_ROOT}/${path}`, { method: 'PATCH', headers: { ...headers, 'If-Match': existing[0].__metadata?.etag || '*' }, body: JSON.stringify(data), redirect: 'manual' });
    await sapJson(response, 'SAP Creation status update');
  } else {
    const parentPath = `YY1_SUPPLIER_ONBOARDING(guid'${uuid}')/to_SAPCreation`;
    const response = await fetch(`${SERVICE_ROOT}/${parentPath}`, { method: 'POST', headers, body: JSON.stringify(data), redirect: 'manual' });
    await sapJson(response, 'SAP Creation record creation');
  }
}

async function loadSupplierCreationData(parent) {
  const filter = `SAP_PARENT_UUID eq guid'${String(parent.SAP_UUID).toLowerCase()}'`;
  const sets = { general: 'YY1_SUPPLIERGENERALDATA_SUPPLI', tax: 'YY1_TAXREGISTRATION_SUPPLIER_O', contact: 'YY1_PURCHASECONTACT_SUPPLIER_O', bank: 'YY1_BANKDATA_SUPPLIER_ONBOARDI' };
  const loaded = await Promise.all(Object.entries(sets).map(async ([key, set]) => [key, (await readSapCollection(SERVICE_ROOT, set, `?$filter=${encodeURIComponent(filter)}&$top=1`))[0] || {}]));
  return Object.fromEntries(loaded);
}

async function writeApprovalLog(parent, stage, decision, comment, req) {
  const target = stage === 'purchase'
    ? { navigation: 'to_PurchaseApproval', entitySet: 'YY1_PURCHASEAPPROVAL_SUPPLI000', commentField: 'PurchaseApprComment' }
    : { navigation: 'to_FinanceApproval', entitySet: 'YY1_FINANCEAPPROVAL_SUPPLIER_O', commentField: 'FinanceApprComment' };
  const countUrl = new URL(`${SERVICE_ROOT}/${target.entitySet}`);
  countUrl.searchParams.set('$inlinecount', 'allpages'); countUrl.searchParams.set('$top', '1'); countUrl.searchParams.set('$select', 'ActionID');
  const countResponse = await fetch(countUrl, { headers: sapAuthHeaders(), redirect: 'follow' });
  const countData = await sapJson(countResponse, 'SAP approval log lookup');
  const count = Number(countData.__count);
  if (!Number.isFinite(count)) throw new Error('SAP did not return an approval log count.');
  const csrf = await getCsrf('YY1_SUPPLIER_ONBOARDING');
  const actionBody = {
    ActionID: String(count + 1).padStart(10, '0'),
    SupplierID: String(parent.ID || ''),
    ActionTakenBy: cleanHeader(req.headers['x-forwarded-user'] || req.headers['x-user'] || 'Unknown User').slice(0, 50),
    ActionTakenOn: `/Date(${Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate())})/`,
    [target.commentField]: comment,
    Status: decision === 'Approved' ? '02' : decision === 'Rejected' ? '03' : '01'
  };
  const response = await fetch(`${SERVICE_ROOT}/YY1_SUPPLIER_ONBOARDING(guid'${String(parent.SAP_UUID).toLowerCase()}')/${target.navigation}`, {
    method: 'POST', headers: { ...sapAuthHeaders(), 'X-CSRF-Token': csrf.token, ...(csrf.cookies ? { Cookie: csrf.cookies } : {}), 'Content-Type': 'application/json' },
    body: JSON.stringify(actionBody), redirect: 'manual'
  });
  await sapJson(response, `${stage} approval log creation`);
}

async function approvalDecision(req, res) {
  if (!SAP_USERNAME || !SAP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'SAP credentials are not configured on the server.' }));
  let payload;
  try { payload = JSON.parse((await readBody(req)).toString('utf8') || '{}'); }
  catch { return send(res, 400, JSON.stringify({ error: 'Request must contain valid JSON.' })); }
  const uuid = String(payload.uuid || '');
  const decision = String(payload.decision || '');
  const comment = String(payload.comment || '');
  if (!/^[\da-f-]{36}$/i.test(uuid)) return send(res, 400, JSON.stringify({ error: 'A valid onboarding UUID is required.' }));
  if (comment.length > 500) return send(res, 400, JSON.stringify({ error: 'Comments must be 500 characters or fewer.' }));
  if (!['Approved', 'Rejected', 'Sent Back'].includes(decision)) return send(res, 400, JSON.stringify({ error: 'Choose Approve, Reject, or Send Back.' }));

  try {
    const parentPath = `YY1_SUPPLIER_ONBOARDING(guid'${uuid.toLowerCase()}')`;
    const parentResponse = await fetch(`${SERVICE_ROOT}/${parentPath}`, { headers: sapAuthHeaders(), redirect: 'follow' });
    if (!parentResponse.ok) return send(res, parentResponse.status === 404 ? 404 : 502, JSON.stringify({ error: `SAP could not load this onboarding (${parentResponse.status}).` }));
    const parentData = await parentResponse.json();
    const parent = parentData?.d || parentData;
    const current = String(parent.Status || '');
    const stage = current === '3' ? 'purchase' : ['4', '7'].includes(current) ? 'finance' : '';
    if (!stage) return send(res, 409, JSON.stringify({ error: 'This onboarding is no longer awaiting an approval action.' }));

    const statusByDecision = stage === 'purchase'
      ? { Approved: '4', Rejected: '5', 'Sent Back': '6' }
      : { Approved: '8', Rejected: '9', 'Sent Back': '10' };
    let creation = null;
    let creationError = '';

    // Finance approval is reflected in the CBO before the separate BP OData POST starts.
    if (stage === 'finance' && decision === 'Approved') {
      await updateOnboardingStatus(parent, '8');
      try {
        const { general, tax, contact, bank } = await loadSupplierCreationData(parent);
        creation = await postBusinessPartner(parent, general, tax, contact, bank);
        await upsertSapCreation(parent, creation);
        await writeApprovalLog(parent, stage, decision, comment, req);
        await updateOnboardingStatus(parent, '11');
      } catch (error) {
        creation = error.sapCreation || creation;
        creationError = error.message || 'SAP Business Partner creation failed.';
        try { await upsertSapCreation(parent, creation || {}, creationError); }
        catch (recordError) { creationError += ` SAP Creation error could not be saved: ${recordError.message}`; }
        try { await updateOnboardingStatus(parent, '7'); }
        catch (rollbackError) { creationError += ` Finance review status could not be restored: ${rollbackError.message}`; }
      }
      return send(res, 200, JSON.stringify({ status: parent.Status, stage, decision, creation, creationError }));
    }

    await writeApprovalLog(parent, stage, decision, comment, req);
    await updateOnboardingStatus(parent, statusByDecision[decision]);
    return send(res, 200, JSON.stringify({ status: statusByDecision[decision], stage, decision }));
  } catch (error) {
    console.error('Supplier approval action failed:', error.message);
    return send(res, 502, JSON.stringify({ error: error.message || 'SAP approval action failed.' }));
  }
}

async function retrySupplierCreation(req, res) {
  if (!SAP_USERNAME || !SAP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'SAP credentials are not configured on the server.' }));
  let payload;
  try { payload = JSON.parse((await readBody(req)).toString('utf8') || '{}'); }
  catch { return send(res, 400, JSON.stringify({ error: 'Request must contain valid JSON.' })); }
  const uuid = String(payload.uuid || '');
  if (!/^[\da-f-]{36}$/i.test(uuid)) return send(res, 400, JSON.stringify({ error: 'A valid onboarding UUID is required.' }));
  let parent;
  let priorCreation = {};
  try {
    const parentPath = `YY1_SUPPLIER_ONBOARDING(guid'${uuid.toLowerCase()}')`;
    const response = await fetch(`${SERVICE_ROOT}/${parentPath}`, { headers: sapAuthHeaders(), redirect: 'follow' });
    parent = await sapJson(response, 'Supplier onboarding lookup');
    const status = String(parent.Status);
    const existing = await readSapCollection(SERVICE_ROOT, 'YY1_SAPCREATION_SUPPLIER_ONBOA', `?$filter=${encodeURIComponent(`SAP_PARENT_UUID eq guid'${uuid.toLowerCase()}'`)}&$top=1`);
    priorCreation = existing[0] || {};
    const hasSavedFailure = Boolean(existing[0]?.ErrorMessage);
    if (!['8', '11'].includes(status) || (status === '11' && !hasSavedFailure)) return send(res, 409, JSON.stringify({ error: 'Only a Finance-approved onboarding with a saved SAP creation issue can be retried.' }));
    const { general, tax, contact, bank } = await loadSupplierCreationData(parent);
    const created = await postBusinessPartner(parent, general, tax, contact, bank);
    await upsertSapCreation(parent, created);
    await updateOnboardingStatus(parent, '11');
    return send(res, 200, JSON.stringify({ status: '11', ...created }));
  } catch (error) {
    console.error('SAP supplier creation retry failed:', error.message);
    if (error.sapCreation) priorCreation = { ...priorCreation, BPNumber: error.sapCreation.bpNumber, SupplierNumber: error.sapCreation.supplierNumber };
    const message = error.message || 'SAP supplier creation retry failed.';
    if (parent?.SAP_UUID) {
      try {
        await upsertSapCreation(parent, { bpNumber: priorCreation.BPNumber, supplierNumber: priorCreation.SupplierNumber }, message);
        await updateOnboardingStatus(parent, '7');
        return send(res, 200, JSON.stringify({ status: '7', rolledBack: true, creationError: message }));
      } catch (rollbackError) {
        return send(res, 502, JSON.stringify({ error: `${message} Finance review status could not be restored: ${rollbackError.message}`, status: parent.Status }));
      }
    }
    return send(res, 502, JSON.stringify({ error: message }));
  }
}

function sapAuthHeaders() {
  return { Authorization: `Basic ${Buffer.from(`${SAP_USERNAME}:${SAP_PASSWORD}`).toString('base64')}`, Accept: 'application/json' };
}

async function getSupplierByAccessToken(accessToken) {
  if (!/^[a-f0-9]{64}$/i.test(accessToken)) return null;
  const endpoint = new URL(`${SERVICE_ROOT}/YY1_SUPPLIER_ONBOARDING`);
  endpoint.searchParams.set('$filter', `AccessToken eq '${accessToken}'`);
  endpoint.searchParams.set('$top', '1');
  const response = await fetch(endpoint, { headers: sapAuthHeaders(), redirect: 'follow' });
  if (!response.ok) throw new Error(`SAP invitation lookup returned ${response.status}.`);
  const data = await response.json();
  const value = data?.d || data;
  return (Array.isArray(value?.results) ? value.results : Array.isArray(value) ? value : [value]).find(Boolean) || null;
}

async function readSupplierOnboardingStatus(req, res, cors, creation) {
  const token = String(req.headers['x-supplier-access-token'] || '');
  try {
    const parent = await getSupplierByAccessToken(token);
    if (!SAP_UUID.test(parent?.SAP_UUID) || parent.AccessToken !== token)
      return send(res, 401, JSON.stringify({ error: 'A valid supplier onboarding invitation is required.' }), undefined, cors);

    const uuid = parent.SAP_UUID.toLowerCase();
    const filter = `SAP_PARENT_UUID eq guid'${uuid}'`;
    async function readLog(entity, fields) {
      let query = `?$filter=${encodeURIComponent(filter)}&$select=SAP_PARENT_UUID,${fields}`;
      const results = [];
      const selectedFields = fields.split(',');
      const visited = new Set();
      const endpoint = `${SERVICE_ROOT}/${entity}`;
      while (query && !visited.has(query)) {
        visited.add(query);
        const page = await sapJson(await fetch(endpoint + query, { headers: sapAuthHeaders() }), 'Read SAP onboarding history');
        for (const row of page.results || []) {
          if (String(row.SAP_PARENT_UUID).toLowerCase() === uuid)
            results.push(Object.fromEntries(selectedFields.map(field => [field, row[field]])));
        }
        if (!page.__next) break;
        const params = new URL(page.__next, endpoint).searchParams;
        params.set('$filter', filter);
        params.set('$select', `SAP_PARENT_UUID,${fields}`);
        query = `?${params}`;
      }
      return results;
    }

    const response = {
      onboarding: { ID: parent.ID, REQID: parent.REQID, SupplierName: parent.SupplierName, Status: parent.Status, Status_Text: parent.Status_Text }
    };
    if (creation) {
      response.creation = await readLog('YY1_SAPCREATION_SUPPLIER_ONBOA', 'BPNumber,SupplierNumber,PostingStatus,PostingStatus_Text,ErrorMessage');
    } else {
      const fields = 'ActionID,Status,Status_Text,ActionTakenBy,ActionTakenOn';
      [response.purchase, response.finance] = await Promise.all([
        readLog('YY1_PURCHASEAPPROVAL_SUPPLI000', `${fields},PurchaseApprComment`),
        readLog('YY1_FINANCEAPPROVAL_SUPPLIER_O', `${fields},FinanceApprComment`)
      ]);
    }
    return send(res, 200, JSON.stringify(response), undefined, cors);
  } catch (error) {
    console.error('Supplier onboarding status lookup failed:', error.message);
    return send(res, 502, JSON.stringify({ error: 'Could not load onboarding status from SAP.' }), undefined, cors);
  }
}

async function hasAddressCorrectionIssue(parent) {
  const uuid = String(parent?.SAP_UUID || '').toLowerCase();
  if (!/^[\da-f-]{36}$/i.test(uuid)) return false;
  const filter = `SAP_PARENT_UUID eq guid'${uuid}'`;
  const records = await readSapCollection(SERVICE_ROOT, 'YY1_SAPCREATION_SUPPLIER_ONBOA', `?$filter=${encodeURIComponent(filter)}&$top=1`);
  return /pin code|postal code|country .*not a valid|address/i.test(String(records[0]?.ErrorMessage || ''));
}

async function authorizeOData(req, url, odata) {
  const token = String(req.headers['x-supplier-access-token'] || '');
  const isParentCreate = req.method === 'POST' && odata.path === 'YY1_SUPPLIER_ONBOARDING';
  if (!token) {
    if (isParentCreate) return { allowed: true };
    if (req.method === 'GET' && odata.path === 'YY1_SUPPLIER_ONBOARDING') return { allowed: true, directSupplierList: true };
    if (req.method === 'GET' && odata.entity === 'YY1_SAPCREATION_SUPPLIER_ONBOA') return { allowed: true, directSapCreationList: true };
    const directFilter = url.searchParams.get('$filter') || '';
    if (req.method === 'GET' && SUPPLIER_CHILD_SETS.has(odata.entity)
        && /(?:^|\s+and\s+)SAP_PARENT_UUID\s+eq\s+guid'[\da-f-]{36}'(?:$|\s+and\s+)/i.test(directFilter)) return { allowed: true };
    return { allowed: false, status: 401, error: 'A supplier invitation token is required for this request.' };
  }

  const parent = await getSupplierByAccessToken(token);
  if (!parent?.SAP_UUID || !/^[\da-f-]{36}$/i.test(parent.SAP_UUID)) return { allowed: false, status: 401, error: 'The supplier invitation token is invalid.' };
  const parentUuid = parent.SAP_UUID.toLowerCase();
  const parentPath = `YY1_SUPPLIER_ONBOARDING(guid'${parentUuid}')`;
  const currentStatus = String(parent.Status || '');
  const correctionAllowed = req.method !== 'GET' && currentStatus === '7' ? await hasAddressCorrectionIssue(parent) : false;
  const supplierCanEdit = ['1', '2', '6', '10'].includes(currentStatus) || correctionAllowed;
  const filter = url.searchParams.get('$filter') || '';
  const exactParentLookup = req.method === 'GET' && odata.path === 'YY1_SUPPLIER_ONBOARDING'
    && filter.replace(/\s+/g, ' ').trim() === `AccessToken eq '${token}'`;
  const keyedParentLookup = req.method === 'GET' && odata.path.toLowerCase() === parentPath.toLowerCase();
  if (exactParentLookup || keyedParentLookup) return { allowed: true, parent };
  const keyedParentPatch = req.method === 'PATCH' && odata.entity === 'YY1_SUPPLIER_ONBOARDING'
    && odata.path.toLowerCase() === parentPath.toLowerCase();
  if (keyedParentPatch && supplierCanEdit) return { allowed: true, parent, supplierStatusPatch: true, correctionAllowed };
  if (keyedParentPatch) return { allowed: false, status: 403, error: 'Supplier changes are not allowed while this onboarding is under review.' };

  const childSets = SUPPLIER_CHILD_SETS;
  const parentFilter = new RegExp(`(?:^|\\s+and\\s+)SAP_PARENT_UUID\\s+eq\\s+guid'${parentUuid}'(?:$|\\s+and\\s+)`, 'i');
  if (req.method === 'GET' && childSets.has(odata.entity) && parentFilter.test(filter)) return { allowed: true, parent };

  const navigationPath = odata.path.match(/^YY1_SUPPLIER_ONBOARDING\(guid'([\da-f-]{36})'\)\/(to_[A-Za-z]+)$/i);
  if (req.method === 'POST' && navigationPath && navigationPath[1].toLowerCase() === parentUuid
      && CHILD_NAVIGATIONS.has(navigationPath[2]) && navigationPath[2] !== 'to_SAPCreation' && supplierCanEdit) return { allowed: true, parent };

  const keyedChild = req.method === 'PATCH' && childSets.has(odata.entity)
    ? odata.path.match(/\(guid'([\da-f-]{36})'\)$/i) : null;
  if (keyedChild) {
    const childUuid = keyedChild[1].toLowerCase();
    const childUrl = new URL(`${SERVICE_ROOT}/${odata.entity}`);
    childUrl.searchParams.set('$filter', `SAP_PARENT_UUID eq guid'${parentUuid}' and SAP_UUID eq guid'${childUuid}'`);
    childUrl.searchParams.set('$top', '1');
    const childResponse = await fetch(childUrl, { headers: sapAuthHeaders(), redirect: 'follow' });
    if (childResponse.ok) {
      const childData = await childResponse.json();
      const childResult = childData?.d || childData;
      const found = Array.isArray(childResult?.results) ? childResult.results.length > 0 : Boolean(childResult?.SAP_UUID);
      if (found && supplierCanEdit) return { allowed: true, parent };
    }
  }

  return { allowed: false, status: 403, error: 'This invitation is limited to its matching supplier registration.' };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/api/delivery-schedule') {
    const cors = corsHeaders(req);
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (req.method !== 'GET') return send(res, 405, JSON.stringify({ error: 'Delivery Schedule is read-only.' }), undefined, cors);
    if (!SAP_USERNAME || !SAP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'SAP credentials are missing.' }), undefined, cors);
    const supplierToken = String(req.headers['x-supplier-access-token'] || '').trim();
    let supplierContext = Boolean(supplierToken) || url.searchParams.has('token');
    try { supplierContext ||= new URL(req.headers.referer).searchParams.has('token'); } catch { /* No supplier-link referrer. */ }
    if (supplierContext && !supplierToken) return send(res, 401, JSON.stringify({ error: 'A supplier invitation token is required.' }), undefined, cors);
    const deliveryFieldTypes = {
      DocumentNumber: 'string', Supplier: 'string', Material: 'string', DeliveryDate: 'date',
      Type: 'string', LineItem: 'string', ScheduleLine: 'string', Document: 'string', PurchasingOrganization: 'string',
      PurchasingGroup: 'string', CompanyCode: 'string', Currency: 'string', CreatedBy: 'string', CreatedOn: 'date',
      Description: 'string', TargetValue: 'number', TargetQuantity: 'number', UOM: 'string', CurrentOpenQuantity: 'number',
      Plant: 'string', ScheduleQuantity: 'number', ScheduleDeliveryDate: 'date', CumulativeSchedQty: 'number', GRQuantity: 'number'
    };
    const allowedFilters = new Set(['po', 'supplier', 'material', 'date', 'skiptoken', 'limit', 'suggest', 'query', 'token']);
    if ([...url.searchParams.keys()].some(key => !allowedFilters.has(key) && !(key.startsWith('field_') && deliveryFieldTypes[key.slice(6)])))
      return send(res, 400, JSON.stringify({ error: 'Unsupported Delivery Schedule filter.' }), undefined, cors);
    try {
      const supplierScope = supplierContext ? await resolveRfqSupplierByAccessToken(supplierToken) : null;
      const endpoint = new URL(`${DELIVERY_SCHEDULE_SERVICE_ROOT}/Z_SA_PO_OPENLINES`);
      endpoint.searchParams.set('$format', 'json');
      const literal = value => `'${value.replace(/'/g, "''")}'`;
      const filters = [];
      const po = url.searchParams.get('po')?.trim();
      const supplier = url.searchParams.get('supplier')?.trim();
      const material = url.searchParams.get('material')?.trim();
      const date = url.searchParams.get('date')?.trim();
      const skiptoken = url.searchParams.get('skiptoken')?.trim();
      const limit = url.searchParams.get('limit')?.trim();
      const suggestionField = url.searchParams.get('suggest')?.trim();
      const suggestionQuery = url.searchParams.get('query')?.trim();
      if (suggestionField) {
        if (!deliveryFieldTypes[suggestionField] || deliveryFieldTypes[suggestionField] === 'date')
          return send(res, 400, JSON.stringify({ error: 'Unsupported Delivery Schedule suggestion field.' }), undefined, cors);
        if (!suggestionQuery || suggestionQuery.length > 100)
          return send(res, 400, JSON.stringify({ error: 'Enter a suggestion search value.' }), undefined, cors);
      } else if (suggestionQuery) return send(res, 400, JSON.stringify({ error: 'A suggestion field is required.' }), undefined, cors);
      if (supplierScope) filters.push(`Supplier eq ${literal(supplierScope.supplierNumber)}`);
      if (po) filters.push(`contains(DocumentNumber,${literal(po)})`);
      if (supplier) filters.push(`contains(Supplier,${literal(supplier)})`);
      if (material) filters.push(`(contains(Material,${literal(material)}) or contains(Description,${literal(material)}))`);
      if (suggestionField && suggestionField !== 'Description') filters.push(`contains(${suggestionField},${literal(suggestionQuery)})`);
      else if (suggestionField === 'Description') filters.push(`contains(Description,${literal(suggestionQuery)})`);
      if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) filters.push(`DeliveryDate eq ${date}`);
      else if (date) return send(res, 400, JSON.stringify({ error: 'Delivery Date must be a valid date.' }), undefined, cors);
      for (const [parameter, fieldValue] of url.searchParams) {
        if (!parameter.startsWith('field_')) continue;
        const field = parameter.slice(6);
        const type = deliveryFieldTypes[field];
        const value = fieldValue.trim();
        if (!value) continue;
        if (type === 'date') {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return send(res, 400, JSON.stringify({ error: `${field} must be a valid date.` }), undefined, cors);
          filters.push(`${field} eq ${value}`);
        } else if (type === 'number') {
          if (!/^-?\d+(\.\d+)?$/.test(value)) return send(res, 400, JSON.stringify({ error: `${field} must be numeric.` }), undefined, cors);
          // Quantity and amount fields have unit/currency annotations in SAP. Keep their
          // comparison client-side so SAP does not reject an unpaired standalone filter.
        } else {
          filters.push(`contains(${field},${literal(value)})`);
        }
      }
      if (filters.length) endpoint.searchParams.set('$filter', filters.join(' and '));
      if (skiptoken) {
        if (!/^\d+$/.test(skiptoken)) return send(res, 400, JSON.stringify({ error: 'Invalid Delivery Schedule page token.' }), undefined, cors);
        endpoint.searchParams.set('$skiptoken', skiptoken);
      }
      if (suggestionField) {
        endpoint.searchParams.set('$top', '20');
      } else if (limit) {
        if (!/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 20) return send(res, 400, JSON.stringify({ error: 'Delivery Schedule suggestion limit must be between 1 and 20.' }), undefined, cors);
        endpoint.searchParams.set('$top', limit);
      }
      if (suggestionField) {
        const columns = ['DocumentNumber', 'Supplier', 'Material', 'Description', 'Type', 'CompanyCode', 'PurchasingOrganization', 'PurchasingGroup', 'Plant', suggestionField];
        endpoint.searchParams.set('$select', [...new Set(columns)].join(','));
        endpoint.searchParams.set('$orderby', `${suggestionField} asc`);
      }
      const upstream = await fetch(endpoint, { headers: sapAuthHeaders(), signal: AbortSignal.timeout(30000) });
      const payload = await sapJson(upstream, 'SAP Delivery Schedule');
      if (suggestionField) {
        const data = payload?.d || payload;
        const sourceRows = Array.isArray(data?.value) ? data.value : Array.isArray(data?.results) ? data.results : [];
        const seen = new Set();
        const suggestions = sourceRows.filter(row => {
          const candidate = row[suggestionField];
          if (candidate === null || candidate === undefined || candidate === '') return false;
          const token = String(candidate);
          if (seen.has(token)) return false;
          seen.add(token);
          return true;
        }).slice(0, 10);
        return send(res, 200, JSON.stringify({ value: suggestions }), undefined, cors);
      }
      if (payload['@odata.nextLink']) {
        const next = new URL(payload['@odata.nextLink'], `${DELIVERY_SCHEDULE_SERVICE_ROOT}/`);
        const expectedPath = `${new URL(`${DELIVERY_SCHEDULE_SERVICE_ROOT}/Z_SA_PO_OPENLINES`).pathname}`;
        const nextToken = next.searchParams.get('$skiptoken');
        if (next.origin !== new URL(DELIVERY_SCHEDULE_SERVICE_ROOT).origin || next.pathname !== expectedPath || !nextToken || !/^\d+$/.test(nextToken))
          throw new Error('SAP returned an unexpected Delivery Schedule continuation link.');
        const nextParams = new URLSearchParams();
        for (const key of ['po', 'supplier', 'material', 'date']) if (url.searchParams.has(key)) nextParams.set(key, url.searchParams.get(key));
        for (const [key, value] of url.searchParams) if (key.startsWith('field_')) nextParams.set(key, value);
        if (limit) nextParams.set('limit', limit);
        nextParams.set('skiptoken', nextToken);
        payload['@odata.nextLink'] = `/api/delivery-schedule?${nextParams}`;
      }
      return send(res, 200, JSON.stringify(payload), undefined, cors);
    } catch (error) {
      console.error('Delivery Schedule request failed:', error.message);
      return send(res, 502, JSON.stringify({ error: sapConnectionError(error) }), undefined, cors);
    }
  }
  if (url.pathname.startsWith('/api/open-po/')) {
    const cors = corsHeaders(req);
    const entity = url.pathname.slice('/api/open-po/'.length);
    const allPo = ALL_PO_ENTITY_SETS.has(entity);
    let supplierContext = Boolean(req.headers['x-supplier-access-token']) || url.searchParams.has('token');
    try { supplierContext ||= new URL(req.headers.referer).searchParams.has('token'); } catch { /* No referring page. */ }
    const poInboxAccess = req.headers['x-po-inbox-access'] === 'true' || url.searchParams.get('poInbox') === 'true';
    if (supplierContext && (!poInboxAccess || allPo)) return send(res, 403, JSON.stringify({ error: allPo ? 'View / Download PO is available only in company view.' : 'Open PO Report is available only in company view.' }), undefined, cors);
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (req.method !== 'GET') return send(res, 405, JSON.stringify({ error: 'Open PO Report is read-only.' }), undefined, cors);
    if (!allPo && !OPEN_PO_ENTITY_SETS.has(entity)) return send(res, 404, JSON.stringify({ error: 'Unknown Open PO entity.' }), undefined, cors);
    if (!SAP_USERNAME || !SAP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'SAP credentials are missing.' }), undefined, cors);
    const allowedOptions = new Set(['$filter', '$orderby', '$top', '$skip', '$count', '$skiptoken', 'poInbox']);
    if ([...url.searchParams.keys()].some(key => !allowedOptions.has(key))) return send(res, 400, JSON.stringify({ error: 'Unsupported Open PO query option.' }), undefined, cors);
    const top = Number(url.searchParams.get('$top') || 50);
    if (!Number.isInteger(top) || top < 1 || top > 100) return send(res, 400, JSON.stringify({ error: 'Open PO page size must be between 1 and 100.' }), undefined, cors);
    url.searchParams.set('$top', String(top));
    const isSummary = entity === 'OpenPOItemHistorySum' || entity === 'OpenPOItemScheduleSum';
    try {
      if (supplierContext) {
        const accessToken = String(req.headers['x-supplier-access-token'] || url.searchParams.get('token') || '').trim();
        if (!accessToken) return send(res, 401, JSON.stringify({ error: 'A supplier invitation token is required.' }), undefined, cors);
        const supplier = await resolveRfqSupplierByAccessToken(accessToken);
        const supplierFilter = `Supplier eq '${String(supplier.supplierNumber).replace(/'/g, "''")}'`;
        const requestedFilter = url.searchParams.get('$filter');
        if (isSummary) {
          // SAP exposes Supplier on the order header, but neither summary exposes it.
          const purchaseOrder = /^PurchaseOrder eq '(\d{1,10})'$/.exec(requestedFilter || '')?.[1];
          if (!purchaseOrder) return send(res, 400, JSON.stringify({ error: 'A single purchase order number is required for supplier summaries.' }), undefined, cors);
          const orderFilter = `PurchaseOrder eq '${purchaseOrder}'`;
          const ownershipParams = new URLSearchParams({ $filter: `${orderFilter} and ${supplierFilter}`, $top: '1' });
          const ownership = await fetch(`${OPEN_PO_SERVICE_ROOT}/OpenPOHeader?${ownershipParams}`, {
            headers: sapAuthHeaders(), signal: AbortSignal.timeout(30000)
          });
          const header = await sapJson(ownership, 'Verify SAP purchase order ownership');
          if (!header.value?.some(row => row.PurchaseOrder === purchaseOrder && row.Supplier === supplier.supplierNumber))
            return send(res, 403, JSON.stringify({ error: 'This purchase order is unavailable for your supplier account.' }), undefined, cors);
          url.searchParams.set('$filter', orderFilter);
        } else {
          url.searchParams.set('$filter', requestedFilter ? `(${supplierFilter}) and (${requestedFilter})` : supplierFilter);
        }
      }
      url.searchParams.delete('poInbox');
      const upstream = await fetch(`${OPEN_PO_SERVICE_ROOT}/${entity}?${url.searchParams}`, { headers: sapAuthHeaders(), signal: AbortSignal.timeout(30000) });
      const payload = await upstream.json();
      if (payload['@odata.nextLink']) {
        const next = new URL(payload['@odata.nextLink'], `${OPEN_PO_SERVICE_ROOT}/${entity}`);
        if (next.origin !== new URL(OPEN_PO_SERVICE_ROOT).origin || next.pathname !== new URL(`${OPEN_PO_SERVICE_ROOT}/${entity}`).pathname) throw new Error('SAP returned an unexpected Open PO continuation link.');
        if (supplierContext && isSummary)
          next.searchParams.set('$filter', url.searchParams.get('$filter'));
        payload['@odata.nextLink'] = `/api/open-po/${entity}${next.search}`;
      }
      return send(res, upstream.status, JSON.stringify(payload), undefined, cors);
    } catch (error) {
      console.error('Open PO request failed:', error.message);
      return send(res, 502, JSON.stringify({ error: sapConnectionError(error) }), undefined, cors);
    }
  }
  if (url.pathname === '/api/supplier/onboarding-status' || url.pathname === '/api/supplier/sap-creation-status') {
    const cors = corsHeaders(req);
    if (req.method !== 'GET') return send(res, 405, JSON.stringify({ error: 'GET is required.' }), undefined, cors);
    return readSupplierOnboardingStatus(req, res, cors, url.pathname.endsWith('/sap-creation-status'));
  }
  if (url.pathname === '/api/company/rfq/quotation-comparison/suggestions') {
    return getQuotationComparisonSuggestions(req, res, url);
  }
  if (url.pathname === '/api/company/rfq/quotation-comparison') {
    return getQuotationComparison(req, res, url);
  }
  if (url.pathname === '/api/rfq/quotation' || url.pathname === '/api/rfq/quotation/from-rfq') {
    const cors = corsHeaders(req);
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...cors, 'Access-Control-Max-Age': '600' }); return res.end(); }
    if (req.method !== 'POST' && !(req.method === 'PATCH' && url.pathname === '/api/rfq/quotation'))
      return send(res, 405, JSON.stringify({ error: 'This quotation request method is not supported.' }), undefined, cors);
    return saveQuotationFromRfq(req, res, cors, true);
  }
  if (url.pathname === '/api/company/rfq/quotation') {
    const cors = corsHeaders(req);
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...cors, 'Access-Control-Max-Age': '600' }); return res.end(); }
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ error: 'POST is required.' }), undefined, cors);
    if (req.headers['x-supplier-access-token'] || url.searchParams.has('token')) return send(res, 403, JSON.stringify({ error: 'Company quotation submission is not available from supplier view.' }), undefined, cors);
    return saveQuotationFromRfq(req, res, cors);
  }
  const companyQuotationPath = url.pathname.match(/^\/company\/api\/quotations(?:\/(\d{1,10}))?$/);
  if (companyQuotationPath) {
    const companyRevision = url.searchParams.get('mode') === 'revise';
    const reviseWrite = companyRevision && Boolean(companyQuotationPath[1]) && req.method === 'PATCH';
    if (req.method !== 'GET' && !reviseWrite)
      return send(res, 405, JSON.stringify({ error: 'This quotation request method is not supported.' }));
    let supplierContext = Boolean(req.headers['x-supplier-access-token']) || url.searchParams.has('token');
    try { supplierContext ||= new URL(req.headers.referer).searchParams.has('token'); } catch { /* No referring page. */ }
    if (supplierContext) return send(res, 403, JSON.stringify({ error: 'Company quotations are unavailable from supplier view.' }));
    if (companyRevision) return reviseSubmittedQuotation(req, res, {}, companyQuotationPath[1]);
    if (companyQuotationPath[1] || (!url.searchParams.has('rfq') && !url.searchParams.has('supplier')))
      return getQuotationTracking(req, res, {}, companyQuotationPath[1], url.searchParams, true);
    try {
      const rfqNumber = String(url.searchParams.get('rfq') || '').trim();
      const supplierNumber = String(url.searchParams.get('supplier') || '').trim();
      if (!rfqNumber || !supplierNumber) return send(res, 400, JSON.stringify({ error: 'RFQ and supplier are required.' }));
      const rows = await readQuotationHeaders(supplierNumber, rfqNumber);
      return send(res, 200, JSON.stringify({ results: rows }));
    } catch (error) { return send(res, error.statusCode || 502, JSON.stringify({ error: error.message || 'Quotation lookup failed.' })); }
  }
  if (url.pathname === '/api/rfq/quotations' || url.pathname.startsWith('/api/rfq/quotations/')) {
    const cors = corsHeaders(req);
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...cors, 'Access-Control-Max-Age': '600' }); return res.end(); }
    const quotationNumber = url.pathname.slice('/api/rfq/quotations/'.length);
    if (quotationNumber && !/^\d{1,10}$/.test(quotationNumber)) return send(res, 400, JSON.stringify({ error: 'Invalid supplier quotation number.' }), undefined, cors);
    const submittedRevision = url.searchParams.get('mode') === 'revise';
    if (req.method !== 'GET' && !(submittedRevision && quotationNumber && req.method === 'PATCH'))
      return send(res, 405, JSON.stringify({ error: 'This quotation request method is not supported.' }), undefined, cors);
    if (submittedRevision) return reviseSubmittedQuotation(req, res, cors, quotationNumber, true);
    return getQuotationTracking(req, res, cors, quotationNumber, url.searchParams);
  }
  if (url.pathname === '/api/rfq/supplier') {
    const cors = corsHeaders(req);
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...cors, 'Access-Control-Max-Age': '600' }); return res.end(); }
    if (req.method !== 'GET') return send(res, 405, JSON.stringify({ error: 'Supplier RFQ access is read-only.' }), undefined, cors);
    if (!SAP_USERNAME || !SAP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'SAP credentials are missing. For local use, copy .env.example to .env, set SAP_USERNAME and SAP_PASSWORD to valid SAP credentials, then restart the server. For deployment, set both server environment variables and restart the app.' }), undefined, cors);
    const token = String(req.headers['x-supplier-access-token'] || '');
    if (!token) return send(res, 401, JSON.stringify({ error: 'A supplier invitation token is required.' }), undefined, cors);
    try {
      const supplier = await resolveRfqSupplierByAccessToken(token);
      const page = await readSupplierRfqPage(supplier, url.search);
      return send(res, 200, JSON.stringify(page), undefined, cors);
    } catch (error) {
      return send(res, error.statusCode || 502, JSON.stringify({ error: error.statusCode ? error.message : 'Supplier RFQ records could not be loaded from SAP.' }), undefined, cors);
    }
  }

  if (url.pathname.startsWith('/api/rfq/odata/')) {
    const cors = corsHeaders(req);
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...cors, 'Access-Control-Max-Age': '600' }); return res.end(); }
    if (req.method !== 'GET') return send(res, 405, JSON.stringify({ error: 'The RFQ service is read-only; GET is the only supported method.' }), undefined, cors);
    if (!SAP_USERNAME || !SAP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'SAP credentials are missing. For local use, copy .env.example to .env, set SAP_USERNAME and SAP_PASSWORD to valid SAP credentials, then restart the server. For deployment, set both server environment variables and restart the app.' }), undefined, cors);
    let entity;
    try { entity = decodeURIComponent(url.pathname.slice('/api/rfq/odata/'.length)); }
    catch { return send(res, 400, JSON.stringify({ error: 'Invalid RFQ entity path encoding.' }), undefined, cors); }
    const supplierToken = String(req.headers['x-supplier-access-token'] || '');
    const allowedEntities = supplierToken ? RFQ_ENTITY_SETS : COMPANY_RFQ_ENTITY_SETS;
    if (!allowedEntities.has(entity)) return send(res, 404, JSON.stringify({ error: 'Unknown RFQ entity set.' }), undefined, cors);
    try {
      let upstreamUrl = `${RFQ_SERVICE_ROOT}/${entity}${url.search}`;
      if (supplierToken) {
        const { supplierNumber, rfqNumber: invitedRfq } = await resolveRfqSupplierByAccessToken(supplierToken);
        const suppliedFilter = url.searchParams.get('$filter') || '';
        if (entity === 'RFQ_Bidder' || entity === 'Bidderwise_Open_RFQ') {
          const params = new URLSearchParams(url.searchParams);
          let supplierFilter = `Supplier eq '${String(supplierNumber).replace(/'/g, "''")}'`;
          if (invitedRfq) supplierFilter += ` and RequestForQuotation eq '${invitedRfq.replace(/'/g, "''")}'`;
          params.set('$filter', suppliedFilter ? `(${supplierFilter}) and (${suppliedFilter})` : supplierFilter);
          upstreamUrl = `${RFQ_SERVICE_ROOT}/${entity}?${params}`;
        } else {
          const requestMatch = suppliedFilter.match(/RequestForQuotation\s+eq\s+'((?:[^']|'')+)'/i);
          if (!requestMatch) return send(res, 400, JSON.stringify({ error: 'Supplier RFQ details require a specific RFQ number.' }), undefined, cors);
          const requestedNumber = requestMatch[1].replace(/''/g, "'");
          if (invitedRfq && invitedRfq !== requestedNumber)
            return send(res, 403, JSON.stringify({ error: 'This invitation is for a different RFQ.' }), undefined, cors);
          const bidderFilter = `RequestForQuotation eq '${String(requestedNumber).replace(/'/g, "''")}' and Supplier eq '${String(supplierNumber).replace(/'/g, "''")}'`;
          const assigned = await readSapCollection(RFQ_SERVICE_ROOT, 'RFQ_Bidder', `?$filter=${encodeURIComponent(bidderFilter)}&$top=1`);
          if (!assigned.length) return send(res, 403, JSON.stringify({ error: 'This RFQ is not assigned to this supplier.' }), undefined, cors);
          const params = new URLSearchParams(url.searchParams);
          const boundFilter = `RequestForQuotation eq '${String(requestedNumber).replace(/'/g, "''")}'`;
          params.set('$filter', suppliedFilter ? `(${boundFilter}) and (${suppliedFilter})` : boundFilter);
          upstreamUrl = `${RFQ_SERVICE_ROOT}/${entity}?${params}`;
        }
      }
      const upstream = await fetch(upstreamUrl, {
        headers: { Accept: req.headers.accept || 'application/json', Authorization: `Basic ${Buffer.from(`${SAP_USERNAME}:${SAP_PASSWORD}`).toString('base64')}` },
        redirect: 'follow'
      });
      const body = Buffer.from(await upstream.arrayBuffer());
      return send(res, upstream.status, body, upstream.headers.get('content-type') || 'application/json; charset=utf-8', { ...cors, ...(upstream.headers.get('etag') ? { ETag: upstream.headers.get('etag') } : {}) });
    } catch (error) {
      console.error('RFQ OData proxy request failed:', sapConnectionError(error));
      return send(res, error.statusCode || 502, JSON.stringify({ error: sapConnectionError(error) }), undefined, cors);
    }
  }

  if (url.pathname.startsWith('/api/odata/')) {
    const cors = corsHeaders(req);
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...cors, 'Access-Control-Max-Age': '600' }); return res.end(); }
    if (!['GET', 'POST', 'PATCH'].includes(req.method)) return send(res, 405, JSON.stringify({ error: 'Supported OData methods are GET, POST, and PATCH.' }), undefined, cors);
    if (!SAP_USERNAME || !SAP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'SAP credentials are missing. Create a .env file from .env.example and set SAP_USERNAME and SAP_PASSWORD.' }), undefined, cors);
    let odata;
    try { odata = getAllowedODataPath(url.pathname.slice('/api/odata/'.length)); }
    catch { return send(res, 400, JSON.stringify({ error: 'Invalid OData path encoding.' }), undefined, cors); }
    if (!odata) return send(res, 404, JSON.stringify({ error: 'Unknown OData entity set or relationship.' }), undefined, cors);
    try {
      const authorization = await authorizeOData(req, url, odata);
      if (!authorization.allowed) return send(res, authorization.status, JSON.stringify({ error: authorization.error }), undefined, cors);
      if (!req.headers['x-supplier-access-token'] && req.method === 'GET' && odata.path === 'YY1_SUPPLIER_ONBOARDING') {
        url.searchParams.set('$select', 'SAP_UUID,ID,REQID,SupplierName,SupplierEmail,PurchasingOrganization,SupplierCategory,Status,Status_Text,SAP_CreatedDateTime');
        // Keep the direct approvals screen bounded; later pages use SAP's server paging token.
        url.searchParams.set('$top', '50');
        if (!url.searchParams.has('$orderby')) url.searchParams.set('$orderby', 'SAP_CreatedDateTime desc');
      }
      if (authorization.directSapCreationList) {
        url.searchParams.set('$select', 'SAP_UUID,SAP_PARENT_UUID,SupplierID,BPNumber,SupplierNumber,PostingStatus,PostingStatus_Text,ErrorMessage');
        url.searchParams.set('$top', '50');
        if (!url.searchParams.has('$orderby')) url.searchParams.set('$orderby', 'SupplierID desc');
      }
      const upstreamUrl = `${SERVICE_ROOT}/${odata.path}${url.search}`;
      const headers = { Accept: req.headers.accept || 'application/json', Authorization: `Basic ${Buffer.from(`${SAP_USERNAME}:${SAP_PASSWORD}`).toString('base64')}` };
      if (req.headers['if-match']) headers['If-Match'] = req.headers['if-match'];
      if (req.method === 'GET') {
        const upstream = await fetch(upstreamUrl, { method: 'GET', headers, redirect: 'follow' });
        const body = Buffer.from(await upstream.arrayBuffer());
        return send(res, upstream.status, body, upstream.headers.get('content-type') || 'application/json; charset=utf-8', { ...cors, ...(upstream.headers.get('etag') ? { ETag: upstream.headers.get('etag') } : {}) });
      }
      const csrf = await getCsrf(odata.entity);
      headers['X-CSRF-Token'] = csrf.token;
      headers['Content-Type'] = req.headers['content-type'] || 'application/json';
      if (csrf.cookies) headers.Cookie = csrf.cookies;
      const body = await readBody(req);
      if (authorization.supplierStatusPatch) {
        let patch;
        try { patch = JSON.parse(body.toString('utf8') || '{}'); } catch { return send(res, 400, JSON.stringify({ error: 'Status update must contain valid JSON.' }), undefined, cors); }
        const currentStatus = String(authorization.parent?.Status || '');
        const targetStatus = String(patch?.Status || '');
        const validFields = Object.keys(patch).length === 1 && Object.keys(patch)[0] === 'Status';
        const allowedTargets = currentStatus === '10' ? ['10', '7'] : currentStatus === '7' && authorization.correctionAllowed ? ['7'] : ['2', '3'];
        const statusCanEdit = ['1', '2', '6', '10'].includes(currentStatus) || (currentStatus === '7' && authorization.correctionAllowed);
        if (!validFields || !statusCanEdit || !allowedTargets.includes(targetStatus)) {
          return send(res, 403, JSON.stringify({ error: 'This invitation can only save or submit supplier changes while the onboarding is open or returned.' }), undefined, cors);
        }
      }
      const upstream = await fetch(upstreamUrl, { method: req.method, headers, body, redirect: 'manual' });
      const responseBody = Buffer.from(await upstream.arrayBuffer());
      const passHeaders = { ...cors };
      for (const name of ['content-type', 'etag', 'location']) { const value = upstream.headers.get(name); if (value) passHeaders[name] = value; }
      return send(res, upstream.status, responseBody, upstream.headers.get('content-type') || 'application/json; charset=utf-8', passHeaders);
    } catch (error) {
      console.error('OData proxy request failed:', sapConnectionError(error));
      return send(res, 502, JSON.stringify({ error: sapConnectionError(error) }), undefined, cors);
    }
  }

  if (url.pathname === '/api/approvals/decision') {
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ error: 'POST is required.' }));
    return approvalDecision(req, res);
  }

  if (url.pathname === '/api/sap/supplier-create/retry') {
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ error: 'POST is required.' }));
    return retrySupplierCreation(req, res);
  }

  if (url.pathname === '/api/mail/send-confirmation') {
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ error: 'POST is required.' }));
    let payload;
    try { payload = JSON.parse((await readBody(req)).toString('utf8') || '{}'); }
    catch { return send(res, 400, JSON.stringify({ error: 'Request must contain valid JSON.' })); }
    try {
      const email = cleanHeader(payload.toEmail);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(res, 400, JSON.stringify({ error: 'A valid supplier email is required.' }));
      if (!payload.accessToken) return send(res, 400, JSON.stringify({ error: 'An access token is required.' }));
      const config = getSmtpConfig();
      if (!config.SMTP_HOST || !config.SMTP_USER || !config.SMTP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'The supplierportal-smtp-credentials binding or SMTP environment variables are missing.' }));
      const supplierName = cleanHeader(payload.supplierName) || 'Supplier';
      const senderName = cleanHeader(config.SMTP_SENDER_NAME) || 'Supplier Portal';
      const baseUrl = process.env.PORTAL_BASE_URL || `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000'}`;
      const portalUrl = `${baseUrl.replace(/\/$/, '')}/?token=${encodeURIComponent(payload.accessToken)}#/registration/complete-registration`;
      const detail = (label, value) => `<p><b>${label}:</b> ${escapeHtml(value || '-')}</p>`;
      await sendMail(config, {
        from: `"${senderName}" <${config.SMTP_USER}>`, to: email,
        subject: cleanHeader(`Supplier Onboarding Request Received - ${supplierName}`),
        html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#333"><p>Dear ${escapeHtml(supplierName)},</p><p>Thank you for submitting a supplier onboarding request.</p><p>Please use the link below to continue the supplier onboarding process.</p><p style="margin:25px 0"><a href="${escapeHtml(portalUrl)}" style="background:#123c61;color:#fff;padding:12px 24px;text-decoration:none;border-radius:4px;display:inline-block;font-weight:bold">Open Supplier Onboarding</a></p>${detail('Supplier Name', supplierName)}${detail('Supplier Email', payload.supplierEmail)}${detail('Purchasing Organization', payload.purchasingOrganization)}${detail('Supplier Category', payload.supplierCategory)}<p>Our team will review your request and get back to you shortly.</p><p>Regards,<br>${escapeHtml(senderName)}</p></div>`
      });
      return send(res, 200, JSON.stringify({ status: 'success', message: 'Mail sent successfully.' }));
    } catch (error) {
      console.error('Supplier onboarding confirmation email failed:', error.message);
      return send(res, error.statusCode || 502, JSON.stringify({ error: mailError(error) }));
    }
  }

  if (url.pathname === '/api/rfq/email-status') {
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ error: 'POST is required.' }));
    let payload;
    try {
      payload = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    } catch {
      return send(res, 400, JSON.stringify({ error: 'Request must contain valid JSON.' }));
    }
    if (!Array.isArray(payload.rfqNumbers)) return send(res, 400, JSON.stringify({ error: 'RFQ numbers must be provided as an array.' }));
    const rfqNumbers = [...new Set(payload.rfqNumbers.map(value => cleanHeader(value)))];
    if (!rfqNumbers.length || rfqNumbers.length > 50 || rfqNumbers.some(value => !value || value.length > 10))
      return send(res, 400, JSON.stringify({ error: 'Provide between 1 and 50 valid RFQ numbers.' }));
    if (!SAP_USERNAME || !SAP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'SAP credentials are not configured on the server.' }));
    try {
      const existingRfqs = await findExistingRfqNumbers(rfqNumbers);
      return send(res, 200, JSON.stringify({ existingRfqs }));
    } catch (error) {
      console.error('RFQ invitation status lookup failed:', error.message);
      return send(res, 502, JSON.stringify({ error: 'Existing RFQ CBO records could not be checked.' }));
    }
  }

  if (url.pathname === '/api/rfq/email-details') {
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ error: 'POST is required.' }));
    let payload;
    try {
      payload = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    } catch {
      return send(res, 400, JSON.stringify({ error: 'Request must contain valid JSON.' }));
    }
    if (!Array.isArray(payload.rfqNumbers)) return send(res, 400, JSON.stringify({ error: 'RFQ numbers must be provided as an array.' }));
    const rfqNumbers = [...new Set(payload.rfqNumbers.map(value => cleanHeader(value)))];
    if (!rfqNumbers.length || rfqNumbers.length > 50 || rfqNumbers.some(value => !value || value.length > 10))
      return send(res, 400, JSON.stringify({ error: 'Provide between 1 and 50 valid RFQ numbers.' }));
    if (!SAP_USERNAME || !SAP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'SAP credentials are not configured on the server.' }));
    try {
      const details = await findRfqEmailDetails(rfqNumbers);
      return send(res, 200, JSON.stringify(details));
    } catch (error) {
      console.error('RFQ CBO email details lookup failed:', error.message);
      return send(res, 502, JSON.stringify({ error: 'RFQ CBO email details could not be loaded.' }));
    }
  }

  if (url.pathname === '/api/rfq/po-inbox') {
    if (req.method !== 'GET') return send(res, 405, JSON.stringify({ error: 'GET is required.' }));
    try {
      const accessToken = String(req.headers['x-supplier-access-token'] || '').trim();
      const records = accessToken ? await findRfqEmailSuppliers(accessToken) : [];
      return send(res, 200, JSON.stringify({ records }));
    } catch (error) {
      console.error('RFQ PO inbox lookup failed:', error.message);
      return send(res, 502, JSON.stringify({ error: 'RFQ CBO email records could not be loaded.' }));
    }
  }

  if (url.pathname === '/api/mail/send-rfq-invitation') {
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ error: 'POST is required.' }));
    let payload;
    try {
      payload = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error();
    } catch {
      return send(res, 400, JSON.stringify({ error: 'Request must contain valid JSON.' }));
    }
    let releaseInvitation;
    try {
      const rfqNumber = cleanHeader(payload.rfqNumber);
      const supplierNumber = cleanHeader(payload.supplierNumber);
      if (!rfqNumber || rfqNumber.length > 10) return send(res, 400, JSON.stringify({ error: 'A valid RFQ number is required.' }));
      if (!supplierNumber || supplierNumber.length > 10) return send(res, 400, JSON.stringify({ error: 'A valid bidder supplier number is required.' }));
      const specification = payload.Addtionalspecification;
      if (specification !== undefined && (typeof specification !== 'string' || specification.length > 500))
        return send(res, 400, JSON.stringify({ error: 'Additional specification must be text of at most 500 characters.' }));
      if (!SAP_USERNAME || !SAP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'SAP credentials are not configured on the server.' }));
      const config = getSmtpConfig();
      if (!config.SMTP_HOST || !config.SMTP_USER || !config.SMTP_PASSWORD) return send(res, 503, JSON.stringify({ error: 'The supplierportal-smtp-credentials binding or SMTP environment variables are missing.' }));
      // Requests for the same RFQ share a CBO header. Wait for the previous send to finish.
      const previous = rfqInvitationQueues.get(rfqNumber);
      let release;
      const current = new Promise(resolve => { release = resolve; });
      rfqInvitationQueues.set(rfqNumber, current);
      releaseInvitation = () => {
        if (rfqInvitationQueues.get(rfqNumber) === current) rfqInvitationQueues.delete(rfqNumber);
        release();
      };
      await previous;
      let supplier;
      try { supplier = await resolveRfqSupplier(rfqNumber, supplierNumber); }
      catch (error) {
        if (!error.statusCode) {
          error.message = `SAP supplier lookup failed: ${sapConnectionError(error)}`;
          error.statusCode = 502;
        }
        throw error;
      }
      let invitation;
      try {
        invitation = await prepareRfqInvitationCboData(rfqNumber, supplierNumber, supplier, payload.resend === true);
      } catch (cboError) {
        if (cboError.statusCode) throw cboError;
        throw Object.assign(new Error(`RFQ details could not be saved to the CBO before sending: ${cboError.message}`), { statusCode: 502 });
      }
      const supplierName = cleanHeader(supplier.name).slice(0, 80) || 'Supplier';
      const senderName = cleanHeader(config.SMTP_SENDER_NAME) || 'Supplier Portal';
      const baseUrl = process.env.PORTAL_BASE_URL || `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000'}`;
      const portalUrl = `${baseUrl.replace(/\/$/, '')}/?token=${encodeURIComponent(invitation.token)}#/rfq/rfq-inbox/${encodeURIComponent(rfqNumber)}`;
      const deadline = invitation.dueDate || 'the stated deadline';
      const subject = cleanHeader(`Submit Your Quotation for RFQ - ${rfqNumber}`);
      await sendMail(config, {
        from: `"${senderName}" <${config.SMTP_USER}>`, to: supplier.email, subject,
        html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#333"><p>Dear ${escapeHtml(supplierName)},</p><p>Please submit your quotation for Request for Quotation <b>${escapeHtml(rfqNumber)}</b>.</p><p>Include unit price and currency, delivery date or lead time, payment terms, quotation validity, and technical specifications or deviations.</p><p>Please submit your response by <b>${escapeHtml(deadline)}</b>.</p><p style="margin:25px 0"><a href="${escapeHtml(portalUrl)}" style="background:#123c61;color:#fff;padding:12px 24px;text-decoration:none;border-radius:4px;display:inline-block;font-weight:bold">Open Supplier Portal</a></p><p>For clarification, contact the Purchase Department.</p><p>Regards,<br>${escapeHtml(senderName)}</p></div>`
      });
      try {
        await saveRfqInvitationEmailDetails(invitation, specification);
      } catch (trackingError) {
        const error = new Error(`Invitation email was sent to ${supplier.email}, but RFQ CBO email details could not be saved: ${trackingError.message}`);
        error.emailSent = true;
        error.email = supplier.email;
        throw error;
      }
      return send(res, 200, JSON.stringify({ status: 'success', message: 'RFQ invitation sent successfully.', email: supplier.email }));
    } catch (error) {
      console.error('RFQ invitation processing failed:', error.message);
      const response = { error: error.emailSent ? error.message : mailError(error) };
      if (error.emailSent) Object.assign(response, { emailSent: true, trackingSaved: false, email: error.email });
      return send(res, error.statusCode || 502, JSON.stringify(response));
    } finally {
      releaseInvitation?.();
    }
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', 'text/plain; charset=utf-8');
  let requestedPath;
  try { requestedPath = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname); } catch { return send(res, 400, 'Bad request', 'text/plain; charset=utf-8'); }
  if (requestedPath !== '/index.html' && !/^\/(?:assets|css|js)\/(?:[\w-]+\/)*[\w.-]+\.(?:css|js|json|png|jpe?g|svg|webp|gif|ico)$/i.test(requestedPath))
    return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  const filePath = path.resolve(ROOT, `.${requestedPath}`);
  if (!filePath.startsWith(ROOT + path.sep) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  const contentType = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(filePath).pipe(res);
});

server.on('error', error => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Stop the other process or start with: npm start -- ${PORT + 1}`);
    process.exitCode = 1;
    return;
  }
  console.error('Could not start the Supplier Connect server:', error.message);
  process.exitCode = 1;
});

server.listen(PORT, '0.0.0.0', () => console.log(`Supplier Connect listening on port ${server.address().port}`));
