(() => {
  const esc = Portal.escapeHtml;
  const parseDate = value => {
    const match = String(value).match(/^\/Date\((-?\d+)/);
    return new Date(match ? Number(match[1]) : value || NaN);
  };
  const dateValue = value => {
    if (!value) return '—';
    const date = parseDate(value);
    return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
  };
  const statusText = code => ({ '01': 'In Preparation', '02': 'Submitted', '03': 'Rejected / Not Awarded', '04': 'Accepted / Awarded' })[String(code || '')] || String(code || 'Unknown');
  function statusBadge(code) {
    const color = { '01': 'draft', '02': 'submitted', '03': 'rejected', '04': 'awarded' }[String(code)] || 'unknown';
    return `<span class="rfq-state quotation-status quotation-status--${color}">${esc(statusText(code))}</span>`;
  }
  const value = item => item === null || item === undefined || item === '' ? '—' : String(item);
  async function fetchData(number = '', options = {}, company = false) {
    const token = new URLSearchParams(location.search).get('token') || '';
    const path = `${company ? '/company/api/quotations' : '/api/rfq/quotations'}${number ? `/${encodeURIComponent(number)}` : ''}`;
    const query = new URLSearchParams(options);
    const response = await fetch(query.size ? `${path}?${query}` : path, { headers: { Accept: 'application/json', ...(company ? {} : { 'X-Supplier-Access-Token': token }) } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(payload.error || `Quotation request failed (${response.status}).`), { status: response.status });
    return payload;
  }
  function renderItems(items) {
    return `<div class="rfq-table-wrap"><table class="table rfq-table quotation-items-table"><thead><tr><th>Item</th><th>Description</th><th>Material</th><th>RFQ</th><th>RFQ Item</th><th>Quoted Qty</th><th>Net Price</th><th>Net Value</th><th>Delivery Date</th></tr></thead><tbody>${items.length ? items.map(item => `<tr><td>${esc(value(item.SupplierQuotationItem))}</td><td>${esc(value(item.PurchasingDocumentItemText))}</td><td>${esc(value(item.Material))}</td><td>${esc(value(item.RequestForQuotation))}</td><td>${esc(value(item.RequestForQuotationItem))}</td><td>${esc(value(item.ScheduleLineOrderQuantity))}</td><td>${esc(value(item.NetPriceAmount))} ${esc(value(item.DocumentCurrency))}</td><td>${esc(value(item.NetAmount))} ${esc(value(item.DocumentCurrency))}</td><td>${esc(dateValue(item.ScheduleLineDeliveryDate))}</td></tr>`).join('') : '<tr><td colspan="9" class="rfq-empty">No quotation items were found.</td></tr>'}</tbody></table></div>`;
  }
  async function renderSubmittedRevision(content, number, showList, showError, company) {
    Portal.$('#page-title').textContent = 'Revise Quotation';
    Portal.$('#page-subtitle').textContent = `Supplier quotation ${number}`;
    content.innerHTML = `<div class="rfq-toolbar quotation-revision-toolbar"><button type="button" class="button-secondary" data-revision-back>Back to Quotations</button><span class="quotation-version" data-revision-version hidden>Current Version <strong></strong></span></div><p class="rfq-message" data-revision-message role="status">Loading quotation details…</p>${window.RfqQuotation.quotationSectionTabs()}<section data-revision-detail></section>`;
    const back = content.querySelector('[data-revision-back]');
    back.addEventListener('click', showList);
    const versionBadge = content.querySelector('[data-revision-version]');
    const message = content.querySelector('[data-revision-message]');
    const detail = content.querySelector('[data-revision-detail]');
    const dateInput = raw => {
      if (!raw) return '';
      const match = String(raw).match(/^\/Date\((-?\d+)/);
      const date = match ? new Date(Number(match[1])) : new Date(raw);
      return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
    };
    const input = (name, label, fieldValue, attributes = '') =>
      `<input class="form-control" name="${name}" aria-label="${label}" value="${esc(fieldValue ?? '')}" ${attributes}>`;
    try {
      const { header, items } = await fetchData(number, { mode: 'revise' }, company);
      if (!detail.isConnected) return;
      versionBadge.querySelector('strong').textContent = value(header.VersionNo);
      versionBadge.hidden = false;
      detail.innerHTML = `<form class="card rfq-card rfq-quote-form" data-warn-unsaved>
        <section id="quotation-general" class="quotation-content-section"><h2>General Information</h2><div class="rfq-meta-grid quotation-revision-summary">
          <div><span>Quotation</span><strong>${esc(header.SupplierQuotation)}</strong></div>
          <div><span>RFQ</span><strong>${esc(header.RequestForQuotation)}</strong></div>
          <div><span>Supplier</span><strong>${esc(header.Supplier)}</strong></div>
          <div><span>Status</span><strong>${esc(statusText(header.QTNLifecycleStatus))}</strong></div>
          <div><span>Currency</span><strong>${esc(value(header.DocumentCurrency))}</strong></div>
          <div><span>Submission Date</span><strong>${esc(dateValue(header.QuotationSubmissionDate))}</strong></div>
        </div>
        <div class="rfq-quote-grid">
          <label>Payment Terms${input('PaymentTerms', 'Payment terms', header.PaymentTerms, 'maxlength="4"')}</label>
          <label>Freight / Incoterms${input('IncotermsClassification', 'Incoterms', header.IncotermsClassification, 'maxlength="3"')}</label>
          <label>Supply From Location${input('IncotermsTransferLocation', 'Supply from location', header.IncotermsTransferLocation, 'maxlength="28"')}</label>
          <label>Valid Until${input('BindingPeriodValidityEndDate', 'Valid until', dateInput(header.BindingPeriodValidityEndDate), 'type="date"')}</label>
          ${window.RfqQuotation.chargeFields(header)}
        </div>
        </section>
        <section id="quotation-items" class="quotation-content-section"><div class="rfq-quote-items-heading"><h2>Quotation Items</h2><div class="rfq-quote-file-actions"><button type="button" class="button-primary rfq-quote-file-button" data-revision-download title="Download item details and quotation fields as Excel"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M8 1.5v8m-3-3 3 3 3-3M2 10.5v3h12v-3"/></svg><span>Download Excel</span></button><button type="button" class="button-primary rfq-quote-file-button" data-revision-upload-trigger title="Upload a completed quotation Excel file"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M8 14.5v-8m-3 3 3-3 3 3M2 5.5v-3h12v3"/></svg><span>Upload Excel</span></button><input type="file" data-revision-upload accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden></div></div>
        <div class="rfq-table-wrap"><table class="table rfq-table rfq-quote-items">
          <thead><tr><th>Item</th><th>Description</th><th>Quoted Qty</th><th>Net Price</th><th>Price Unit</th><th>Delivery Date</th><th>Special Conditions</th></tr></thead>
          <tbody>${items.length ? items.map(item => `<tr data-revision-item="${esc(item.SupplierQuotationItem)}" data-rfq-item="${esc(item.RequestForQuotationItem || '')}">
            <td>${esc(item.SupplierQuotationItem)}</td><td>${esc(value(item.PurchasingDocumentItemText || item.Material))}</td>
            <td>${input('ScheduleLineOrderQuantity', 'Quoted quantity', item.ScheduleLineOrderQuantity, 'type="number" min="0" step="0.001"')}</td>
            <td>${input('NetPriceAmount', 'Net price', item.NetPriceAmount, 'type="number" min="0" step="0.001"')}</td>
            <td>${input('NetPriceQuantity', 'Price unit', item.NetPriceQuantity, 'type="number" min="1" step="1"')}</td>
            <td>${input('ScheduleLineDeliveryDate', 'Delivery date', dateInput(Object.hasOwn(item, 'CboDeliveryDate') ? item.CboDeliveryDate : item.ScheduleLineDeliveryDate), 'type="date"')}</td>
            <td>${input('ItemRemarks', 'Special conditions', item.ItemRemarks || '', 'maxlength="500"')}</td>
          </tr>`).join('') : '<tr><td colspan="7" class="rfq-empty">No quotation items were found.</td></tr>'}</tbody>
        </table></div></section>
        ${window.RfqQuotation.attachmentSection()}
        <div class="rfq-quote-actions"><button type="submit" class="button-primary">Save</button></div>
      </form>`;
      message.textContent = '';
      const form = detail.querySelector('form');
      window.RfqQuotation.bindQuotationSections(content);
      window.RfqQuotation.bindAttachmentSection(form);
      const save = form.querySelector('button[type="submit"]');
      const fields = Array.from(form.querySelectorAll('input:not([type="file"])'));
      const initial = new Map(fields.map(field => [field, field.value]));
      const excelColumns = [
        ['RFQ Number', () => header.RequestForQuotation], ['Supplier Number', () => header.Supplier],
        ['RFQ Item', (_, row) => row.dataset.rfqItem], ['Material', (_, row) => items.find(item => String(item.SupplierQuotationItem) === row.dataset.revisionItem)?.Material || ''],
        ['Description', (_, row) => items.find(item => String(item.SupplierQuotationItem) === row.dataset.revisionItem)?.PurchasingDocumentItemText || ''],
        ['Requested Quantity', () => ''], ['Unit of Measure', () => ''],
        ['Quoted Quantity (editable)', (_, row) => row.querySelector('[name=ScheduleLineOrderQuantity]').value],
        ['Price (editable)', (_, row) => row.querySelector('[name=NetPriceAmount]').value],
        ['Price Unit (editable)', (_, row) => row.querySelector('[name=NetPriceQuantity]').value],
        ['Expected Delivery (editable)', (_, row) => row.querySelector('[name=ScheduleLineDeliveryDate]').value],
        ['Special Conditions (editable)', (_, row) => row.querySelector('[name=ItemRemarks]').value]
      ];
      const quotationRows = [...form.querySelectorAll('[data-revision-item]')];
      detail.querySelector('[data-revision-download]').addEventListener('click', () => {
        if (!window.ExcelJS) { window.RfqQuotation.showUploadDialog('Excel support is unavailable.').finish('Excel support is unavailable.', true); return; }
        const workbook = new ExcelJS.Workbook();
        const sheet = workbook.addWorksheet('Quotation Items');
        sheet.addRow(excelColumns.map(([name]) => name));
        quotationRows.forEach(row => sheet.addRow(excelColumns.map(([, getValue]) => getValue(null, row))));
        sheet.views = [{ state: 'frozen', ySplit: 1 }];
        sheet.columns.forEach((column, index) => { column.width = [20,20,16,18,38,20,18,18,16,16,20,40][index]; });
        sheet.getRow(1).font = { bold: true, color: { argb: 'FF123C61' } };
        sheet.getRow(1).alignment = { vertical: 'middle', wrapText: true };
        sheet.autoFilter = { from: 'A1', to: `L${Math.max(1, quotationRows.length + 1)}` };
        workbook.xlsx.writeBuffer().then(buffer => {
          const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
          const link = document.createElement('a'); link.href = url; link.download = `${header.RequestForQuotation}_${header.Supplier}.xlsx`; link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }).catch(error => window.RfqQuotation.showUploadDialog(`Could not create Excel file: ${error.message}`).finish(`Could not create Excel file: ${error.message}`, true));
      });
      const fileInput = detail.querySelector('[data-revision-upload]');
      detail.querySelector('[data-revision-upload-trigger]').addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files[0]; fileInput.value = '';
        if (!file) return;
        if (!window.ExcelJS) { window.RfqQuotation.showUploadDialog('Excel support is unavailable.').finish('Excel support is unavailable.', true); return; }
        const dialog = window.RfqQuotation.showUploadDialog();
        try {
          const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(await file.arrayBuffer());
          const sheet = workbook.getWorksheet('Quotation Items') || workbook.worksheets[0];
          if (!sheet) throw new Error('The workbook has no worksheet.');
          const headers = new Map();
          sheet.getRow(1).eachCell((cell, column) => headers.set(String(cell.text || cell.value || '').trim().toLowerCase().replace(/\s*\(editable\)$/, ''), column));
          const column = name => headers.get(name);
          const rfqColumn = column('rfq number'), supplierColumn = column('supplier number'), itemColumn = column('rfq item');
          if (!rfqColumn || !supplierColumn || !itemColumn) throw new Error('The workbook is missing its RFQ Number, Supplier Number, or RFQ Item column. Download a fresh template.');
          const fileRfq = String(sheet.getRow(2).getCell(rfqColumn).value ?? '').trim();
          const fileSupplier = String(sheet.getRow(2).getCell(supplierColumn).value ?? '').trim();
          if (fileRfq !== String(header.RequestForQuotation).trim()) throw new Error(`RFQ Number mismatch. This page is for RFQ ${header.RequestForQuotation}, but the workbook is for ${fileRfq || '(blank)'}.`);
          if (fileSupplier !== String(header.Supplier).trim()) throw new Error(`Supplier Number mismatch. This page is for supplier ${header.Supplier}, but the workbook is for ${fileSupplier || '(blank)'}.`);
          const editable = ['quoted quantity','price','price unit','expected delivery','special conditions'];
          const columns = Object.fromEntries(editable.map(name => [name, column(name)]));
          const missing = editable.filter(name => !columns[name]);
          if (missing.length) throw new Error(`Missing required columns: ${missing.join(', ')}.`);
          const itemKey = value => String(value ?? '').trim().replace(/^0+/, '') || '0';
          const rowsByRfqItem = new Map(quotationRows.map(row => [itemKey(row.dataset.rfqItem), row]));
          const updates = new Map(), issues = [];
          for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber++) {
            const excelRow = sheet.getRow(rowNumber), itemNumber = excelRow.getCell(itemColumn).value;
            if (itemNumber == null || String(itemNumber).trim() === '') continue;
            const target = rowsByRfqItem.get(itemKey(itemNumber));
            if (!target) { issues.push(`Row ${rowNumber}: item ${itemNumber} was not found in this quotation.`); continue; }
            if (updates.has(target)) { issues.push(`Row ${rowNumber}: duplicate item ${itemNumber}.`); continue; }
            const read = name => excelRow.getCell(columns[name]).value;
            const quantity = read('quoted quantity'), price = read('price'), priceUnit = read('price unit'), dateValue = read('expected delivery'), remarks = read('special conditions');
            const delivery = dateValue instanceof Date ? dateValue.toISOString().slice(0,10) : typeof dateValue === 'number' ? new Date(Date.UTC(1899,11,30) + dateValue * 86400000).toISOString().slice(0,10) : String(dateValue ?? '').trim();
            if (quantity !== null && quantity !== '' && (!Number.isFinite(Number(quantity)) || Number(quantity) < 0)) { issues.push(`Row ${rowNumber}: quoted quantity must be zero or greater.`); continue; }
            if (price !== null && price !== '' && (!Number.isFinite(Number(price)) || Number(price) < 0)) { issues.push(`Row ${rowNumber}: price must be zero or greater.`); continue; }
            if (priceUnit !== null && priceUnit !== '' && (!Number.isInteger(Number(priceUnit)) || Number(priceUnit) < 1)) { issues.push(`Row ${rowNumber}: price unit must be a positive whole number.`); continue; }
            if (delivery && !/^\d{4}-\d{2}-\d{2}$/.test(delivery) && !/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(delivery)) { issues.push(`Row ${rowNumber}: expected delivery must be an Excel date or YYYY-MM-DD.`); continue; }
            if (remarks != null && String(remarks).length > 500) { issues.push(`Row ${rowNumber}: special conditions exceed 500 characters.`); continue; }
            const isoDelivery = /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(delivery) ? (() => { const [month,day,year] = delivery.split('/'); return `${year}-${month.padStart(2,'0')}-${day.padStart(2,'0')}`; })() : delivery;
            updates.set(target, { quantity, price, priceUnit, delivery: isoDelivery, remarks });
          }
          for (const [row, values] of updates) {
            for (const [name, value] of [['ScheduleLineOrderQuantity',values.quantity],['NetPriceAmount',values.price],['NetPriceQuantity',values.priceUnit],['ScheduleLineDeliveryDate',values.delivery],['ItemRemarks',values.remarks]]) {
              if (value == null) continue;
              if (['ScheduleLineOrderQuantity','NetPriceAmount','NetPriceQuantity'].includes(name) && value === '') continue;
              const field = row.querySelector(`[name="${name}"]`); field.value = String(value); field.dispatchEvent(new Event('input', { bubbles: true }));
            }
          }
          dialog.finish(`Imported ${updates.size} item${updates.size === 1 ? '' : 's'}.${issues.length ? ` ${issues.join(' ')} Review the listed rows before saving.` : ''}`);
        } catch (error) { dialog.finish(`Could not import Excel file: ${error.message}`, true); }
      });
      let saving = false;
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (saving || !form.reportValidity()) return;
        const changes = {};
        const itemsByKey = new Map();
        for (const field of fields) {
          if (field.value === initial.get(field)) continue;
          const row = field.closest('[data-revision-item]');
          if (!row) changes[field.name] = field.value;
          else {
            const key = row.dataset.revisionItem;
            if (!itemsByKey.has(key)) itemsByKey.set(key, { SupplierQuotationItem: key });
            itemsByKey.get(key)[field.name] = field.value;
          }
        }
        changes.Items = [...itemsByKey.values()];
        saving = true;
        back.disabled = save.disabled = true;
        fields.forEach(field => { field.disabled = true; });
        try {
          message.textContent = 'Saving revised quotation in SAP?';
          const path = company ? '/company/api/quotations' : '/api/rfq/quotations';
          const token = new URLSearchParams(location.search).get('token') || '';
          const response = await fetch(`${path}/${encodeURIComponent(number)}?mode=revise`, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(company ? {} : { 'X-Supplier-Access-Token': token }) },
            body: JSON.stringify(changes)
          });
          const result = await response.json().catch(() => ({}));
          if (!response.ok) throw Object.assign(new Error(result.error || `Quotation save failed (${response.status}).`), { status: response.status });
          if (!form.isConnected) return;
          Portal.markFormClean(form);
          message.textContent = '';
          const version = result.cbo?.versionNo;
          await Portal.showActionResult('Quotation revised',
            `Quotation ${result.supplierQuotation || number} was saved in SAP${version ? ` and recorded as version ${version}` : ''}.`,
            { button: 'OK' });
          if (form.isConnected) await renderSubmittedRevision(content, number, showList, showError, company);
        } catch (error) {
          if (form.isConnected) showError(message, error);
          await Portal.showActionResult('Quotation revision failed', error.message);
        } finally {
          saving = false;
          back.disabled = save.disabled = false;
          fields.forEach(field => { field.disabled = false; });
        }
      });
    } catch (error) {
      if (detail.isConnected) showError(message, error);
    }
  }
  function historyFields(fields) {
    return `<div class="rfq-meta-grid">${fields.map(([label, content]) =>
      `<div><span>${esc(label)}</span><strong>${esc(value(content))}</strong></div>`).join('')}</div>`;
  }

  function renderVersionSnapshot(header, items) {
    const metadata = [
      ['Quotation', header.SupplierQuotation], ['RFQ', header.RFQNumber], ['Supplier', header.Supplier],
      ['Status', statusText(header.QuotationStatus)], ['Currency', header.DocumentCurrency],
      ['Submission Date', dateValue(header.QuotationSubmissionDate)], ['Valid Until', dateValue(header.BindingPeriodValidityEndDate)],
      ['Payment Terms', header.PaymentTerms], ['Incoterms', header.IncotermsClassification], ['Incoterms Location', header.IncotermsLocation1],
      ['P&F Charges', header.PFCharges], ['Installation Software Charges', header.InstallationSoftwareCharges],
      ['Freight', header.Freight], ['Insurance', header.Insurance], ['Description', header.SAP_Description]
    ];
    const audit = [
      ['Created', dateValue(header.SAP_CreatedDateTime)], ['Created By', header.SAP_CreatedByUser_Text || header.SAP_CreatedByUser],
      ['Last Changed', dateValue(header.SAP_LastChangedDateTime)], ['Last Changed By', header.SAP_LastChangedByUser_Text || header.SAP_LastChangedByUser],
      ['CBO Lifecycle Status', header.SAP_LifecycleStatus_Text || header.SAP_LifecycleStatus], ['CBO Record ID', header.SAP_UUID]
    ];
    const columns = [
      ['Item', 'SupplierQuotationItem'], ['RFQ Item', 'RequestForQuotationItem'], ['Description', 'PurchasingDocumentItemText'],
      ['Material', 'Material'], ['Plant', 'Plant'], ['Quoted Qty', 'ScheduleLineOrderQuantity'], ['Unit', 'OrderQuantityUnit'],
      ['Price', 'NetPriceAmount'], ['Price Unit', 'NetPriceQuantity'], ['Currency', 'DocumentCurrency'],
      ['Delivery Date', 'ScheduleLineDeliveryDate', dateValue], ['Item Remarks', 'ItemRemarks'],
      ['CBO Status', 'SAP_LifecycleStatus_Text'], ['CBO Item ID', 'SAP_UUID']
    ];
    return `<section class="card rfq-card">
      <div class="rfq-card-heading"><h2>Version ${esc(value(header.VersionNo))}</h2>${isCurrentVersion(header) ? '<span class="quotation-version">Current version</span>' : ''}</div>
      ${historyFields(metadata)}
      <div class="quotation-history-notes">${historyFields([['Header Remarks', header.HeaderRemarks], ['Posting Message', header.PostingMessage]])}</div>
      <details class="quotation-history-audit"><summary>Record information</summary>${historyFields(audit)}</details>
      </section><section class="card rfq-card"><div class="rfq-card-heading"><h2>Quotation Items</h2><span>${items.length} item${items.length === 1 ? '' : 's'}</span></div>
      <div class="rfq-table-wrap"><table class="table rfq-table quotation-items-table"><thead><tr>${columns.map(([label]) => `<th>${esc(label)}</th>`).join('')}</tr></thead>
      <tbody>${items.length ? items.map(item => `<tr>${columns.map(([, field, format = value]) => `<td>${esc(format(item[field]))}</td>`).join('')}</tr>`).join('') :
        `<tr><td colspan="${columns.length}" class="rfq-empty">No items were saved for this version.</td></tr>`}</tbody></table></div></section>`;
  }

  function isCurrentVersion(header) {
    return header.IsLatest === true || header.IsLatest === 'true';
  }

  function bindQuotationDetailTabs(container, number, company) {
    const tabs = [...container.querySelectorAll('[role="tab"]')];
    const [general, history] = tabs.map(tab => container.querySelector('#' + tab.getAttribute('aria-controls')));
    let versions;
    let loading = false;

    function showVersions() {
      history.innerHTML = `<section class="card rfq-card"><h2>Version History</h2>
        <div class="rfq-table-wrap"><table class="table rfq-table quotation-history-list"><thead><tr><th>Version</th><th>Status</th><th>Saved On</th><th>Saved By</th><th></th></tr></thead>
        <tbody>${versions.length ? versions.map(version => `<tr><td><strong>${esc(value(version.VersionNo))}</strong> ${isCurrentVersion(version) ? '<span class="quotation-version">Current</span>' : ''}</td>
          <td>${statusBadge(version.QuotationStatus)}</td><td>${esc(dateValue(version.SAP_CreatedDateTime))}</td>
          <td>${esc(value(version.SAP_CreatedByUser_Text || version.SAP_CreatedByUser))}</td>
          <td><button type="button" class="button-secondary" data-open-version="${esc(version.SAP_UUID)}" aria-label="Open version ${esc(version.VersionNo)}">Open</button></td></tr>`).join('') :
          '<tr><td colspan="5" class="rfq-empty">No versions have been saved for this quotation.</td></tr>'}</tbody></table></div></section>`;
      for (const button of history.querySelectorAll('[data-open-version]')) {
        button.addEventListener('click', async () => {
          const id = button.dataset.openVersion;
          history.innerHTML = '<div class="rfq-toolbar"><button type="button" class="button-secondary" data-history-back>Back to Versions</button></div><p class="rfq-message" role="status">Loading version...</p><div data-version-snapshot></div>';
          const back = history.querySelector('[data-history-back]');
          const message = history.querySelector('[role="status"]');
          back.addEventListener('click', () => {
            showVersions();
            history.querySelector(`[data-open-version="${id}"]`)?.focus();
          });
          back.focus();
          try {
            const { header, items } = await fetchData(number, { mode: 'history', version: id }, company);
            if (!message.isConnected) return;
            history.querySelector('[data-version-snapshot]').innerHTML = renderVersionSnapshot(header, items);
            message.hidden = true;
          } catch (error) {
            if (message.isConnected) message.textContent = error.message;
          }
        });
      }
    }

    async function loadHistory() {
      if (versions || loading) return;
      loading = true;
      history.textContent = 'Loading version history...';
      try {
        ({ versions } = await fetchData(number, { mode: 'history' }, company));
        if (history.isConnected) showVersions();
      } catch (error) {
        if (history.isConnected) history.textContent = error.message;
      } finally {
        loading = false;
      }
    }

    function select(index) {
      tabs.forEach((tab, position) => {
        tab.setAttribute('aria-selected', String(position === index));
        tab.tabIndex = position === index ? 0 : -1;
      });
      general.hidden = index !== 0;
      history.hidden = index !== 1;
      if (index === 1) loadHistory();
    }
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => select(index));
      tab.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index;
        select(next);
        tabs[next].focus();
      });
    });
    return general;
  }

  function render(content, back, quotationNumber = '', revision = false, company = false, filters = {}) {
    function showError(message, error) {
      if (!message) return;
      message.textContent = error.message;
    }
    const submittedRevision = revision;
    const title = revision ? 'Revise Quotation' : 'Quotation Tracking';
    const showList = () => {
      Portal.setRoute('rfq', title);
      render(content, back, '', revision, company, filters);
    };
    if (revision && quotationNumber) {
      if (!company && quotationNumber.startsWith('draft/')) window.RfqQuotation.render(content, {}, showList, quotationNumber.slice(6));
      else renderSubmittedRevision(content, quotationNumber, showList, showError, company);
      return;
    }
    Portal.$('#view-label').textContent = company ? 'COMPANY VIEW' : 'SUPPLIER QUOTATIONS';
    if (quotationNumber) {
      Portal.$('#page-title').textContent = 'Quotation Details';
      Portal.$('#page-subtitle').textContent = `Supplier quotation ${quotationNumber}`;
      content.innerHTML = `<div class="rfq-toolbar"><button type="button" class="button-secondary" data-quotation-back>Back to Quotations</button></div>
        <div class="quotation-detail-tabs" role="tablist" aria-label="Quotation details">
          <button type="button" id="quotation-general-tab" role="tab" aria-controls="quotation-general" aria-selected="true">General Information</button>
          <button type="button" id="quotation-history-tab" role="tab" aria-controls="quotation-history" aria-selected="false" tabindex="-1">Version History</button>
        </div>
        <div id="quotation-general" role="tabpanel" aria-labelledby="quotation-general-tab">
          <p class="rfq-message" role="status">Loading quotation details...</p></div>
        <div id="quotation-history" role="tabpanel" aria-labelledby="quotation-history-tab" hidden></div>`;
      content.querySelector('[data-quotation-back]').addEventListener('click', back);
      const detail = bindQuotationDetailTabs(content, quotationNumber, company);
      fetchData(quotationNumber, {}, company).then(({ header, items }) => {
        if (!detail.isConnected) return;
        detail.innerHTML = `<section class="card rfq-card"><div class="rfq-detail-heading"><div><h2>Quotation ${esc(value(header.SupplierQuotation))}</h2><p>Request for Quotation ${esc(value(header.RequestForQuotation))}</p></div>${statusBadge(header.QTNLifecycleStatus)}</div><div class="rfq-meta-grid">${company ? `<div><span>Supplier</span><strong>${esc(value(header.Supplier))}</strong></div>` : ''}<div><span>Quotation Number</span><strong>${esc(value(header.SupplierQuotation))}</strong></div><div><span>Status</span><strong>${esc(statusText(header.QTNLifecycleStatus))} (${esc(value(header.QTNLifecycleStatus))})</strong></div><div><span>Currency</span><strong>${esc(value(header.DocumentCurrency))}</strong></div><div><span>Created</span><strong>${esc(dateValue(header.CreationDate))}</strong></div><div><span>Submission Date</span><strong>${esc(dateValue(header.QuotationSubmissionDate))}</strong></div><div><span>Latest Submission Date</span><strong>${esc(dateValue(header.QuotationLatestSubmissionDate))}</strong></div><div><span>Valid Until</span><strong>${esc(dateValue(header.BindingPeriodValidityEndDate))}</strong></div></div></section><section class="card rfq-card"><div class="rfq-card-heading"><h2>Quotation Items</h2><span>${items.length} item${items.length === 1 ? '' : 's'}</span></div>${renderItems(items)}</section>`;
      }).catch(error => { if (detail.isConnected) showError(detail.querySelector('[role="status"]'), error); });
      return;
    }
    Portal.$('#page-title').textContent = title;
    Portal.$('#page-subtitle').textContent = revision ? 'Submitted Quotations' : company ? 'Supplier quotations in SAP' : 'Supplier quotations created from your RFQ invitations';
    const { filterForm, filterActions } = window.RfqInbox;
    const fields = [
      ['quotation', 'Quotation Number', 'maxlength="10" placeholder="Exact quotation number"'],
      ['rfq', 'RFQ Number', 'maxlength="10" placeholder="Exact RFQ number"'],
      ...(company ? [['supplier', 'Supplier', 'maxlength="10"']] : []),
      ...(!revision ? [['status', 'Status', '', ['01', '02', '03', '04'].map(code => [code, statusText(code)])]] : []),
      ['currency', 'Currency', 'maxlength="5"'],
      ['submissionFrom', 'Submission from', 'type="date"'],
      ['submissionTo', 'Submission to', 'type="date"']
    ];
    content.innerHTML = `<div class="rfq-toolbar"><button type="button" class="button-secondary" data-quotation-back>‹ &nbsp;Return to RFQs & Quotes</button><button type="button" class="button-secondary" data-quotation-refresh>Refresh</button></div><section class="card rfq-card rfq-list-card"><div class="rfq-list-heading"><div><h2>${company ? 'Supplier Quotations' : 'Your Supplier Quotations'}</h2><p>${revision ? 'Open a quotation to edit it.' : 'Open a row to view SAP quotation header and item details.'}</p></div>${filterActions('quotation-list-filters')}</div>${filterForm('quotation-list-filters', fields)}<p class="rfq-message" data-quotation-message role="status" aria-live="polite">Loading quotations…</p><div class="rfq-table-wrap"><table class="table rfq-table quotation-list-table"><thead><tr><th>Quotation</th><th>RFQ</th>${company ? '<th>Supplier</th>' : ''}<th>Status</th><th>Currency</th><th>Created</th><th>Submission Date</th>${submittedRevision ? '<th>Current Version</th><th>Payment Terms</th><th>Valid Until</th>' : revision ? '' : '<th>Items</th>'}<th></th></tr></thead><tbody data-quotation-rows></tbody></table></div></section>`;
    content.querySelector('[data-quotation-back]').addEventListener('click', back);
    content.querySelector('[data-quotation-refresh]').addEventListener('click', showList);
    const body = content.querySelector('[data-quotation-rows]');
    const message = content.querySelector('[data-quotation-message]');
    const form = content.querySelector('[data-rfq-filters]');
    for (const [name, value] of Object.entries(filters)) form.elements.namedItem(name).value = value;
    let allResults = [];
    function renderRows() {
      const results = allResults.filter(header => {
        const exact = { quotation: 'SupplierQuotation', rfq: 'RequestForQuotation', supplier: 'Supplier', status: 'QTNLifecycleStatus', currency: 'DocumentCurrency' };
        if (Object.entries(exact).some(([name, key]) => filters[name] &&
          String(header[key] ?? '').trim().toUpperCase() !== filters[name].toUpperCase())) return false;
        if (!filters.submissionFrom && !filters.submissionTo) return true;
        const date = parseDate(header.QuotationSubmissionDate);
        if (Number.isNaN(date.getTime())) return false;
        const day = date.toISOString().slice(0, 10);
        return (!filters.submissionFrom || day >= filters.submissionFrom) && (!filters.submissionTo || day <= filters.submissionTo);
      });
      body.innerHTML = results.length ? results.slice().sort((a, b) => String(b.CreationDate || '').localeCompare(String(a.CreationDate || ''))).map(header => `<tr data-quotation-row="${esc(header.SupplierQuotation)}"><td><strong>${esc(value(header.SupplierQuotation))}</strong></td><td>${esc(value(header.RequestForQuotation))}</td>${company ? `<td>${esc(value(header.Supplier))}</td>` : ''}<td>${statusBadge(header.QTNLifecycleStatus)}</td><td>${esc(value(header.DocumentCurrency))}</td><td>${esc(dateValue(header.CreationDate))}</td><td>${esc(dateValue(header.QuotationSubmissionDate))}</td>${submittedRevision ? `<td>${esc(value(header.VersionNo))}</td><td>${esc(value(header.PaymentTerms))}</td><td>${esc(dateValue(header.BindingPeriodValidityEndDate))}</td>` : revision ? '' : `<td>${header.itemCount ?? (header.items || []).length}</td>`}<td><button type="button" class="rfq-open" aria-label="Open quotation ${esc(value(header.SupplierQuotation))}">›</button></td></tr>`).join('') : `<tr><td colspan="${submittedRevision ? (company ? 11 : 10) : company ? 9 : 8}" class="rfq-empty">${Object.values(filters).some(Boolean) ? 'No quotations match these filters.' : submittedRevision ? 'No submitted quotations found.' : 'No supplier quotations found.'}</td></tr>`;
      message.textContent = `${results.length} quotation${results.length === 1 ? '' : 's'} found.`;
      const open = row => { const number = row?.dataset.quotationRow; if (!number) return; Portal.setRoute('rfq', title, number); render(content, revision ? back : showList, number, revision, company, filters); };
      body.querySelectorAll('tr[data-quotation-row]').forEach(row => { row.addEventListener('click', event => { if (!event.target.closest('button,a,input,select,textarea,label')) open(row); }); row.querySelector('.rfq-open')?.addEventListener('click', () => open(row)); });
    }
    form.addEventListener('submit', event => {
      event.preventDefault();
      filters = Object.fromEntries([...new FormData(form)].map(([name, value]) => [name, value.trim()]));
      renderRows();
    });
    form.addEventListener('reset', () => {
      filters = {};
      renderRows();
    });
    fetchData('', revision ? { mode: 'revise' } : {}, company).then(({ results = [] }) => {
      if (!body.isConnected) return;
      allResults = results;
      renderRows();
    }).catch(error => { if (message.isConnected) showError(message, error); });
  }
  window.QuotationTracking = { render, fetchData, statusText };
})();
