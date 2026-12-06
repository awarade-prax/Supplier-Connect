(() => {
  const esc = Portal.escapeHtml;
  const dateValue = value => {
    if (!value) return '—';
    const match = String(value).match(/^\/Date\((-?\d+)/);
    const date = match ? new Date(Number(match[1])) : new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
  };
  const statusText = code => ({ '01': 'In Preparation', '02': 'Submitted', '03': 'Rejected / Not Awarded', '04': 'Accepted / Awarded' })[String(code || '')] || String(code || 'Unknown');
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
  function render(content, back, quotationNumber = '', revision = false, company = false) {
    function showError(message, error) {
      if (!message) return;
      message.textContent = error.message;
      if (company && error.status === 401) {
        const link = document.createElement('a');
        link.href = '/company/quotation-tracking';
        link.textContent = 'Sign in to Company View';
        message.append(' ', link);
      }
    }
    const title = revision ? 'Revise Quotation' : 'Quotation Tracking';
    const showList = () => {
      Portal.setRoute('rfq', title);
      render(content, back, '', revision, company);
    };
    if (revision && quotationNumber) {
      window.RfqQuotation.render(content, {}, showList, quotationNumber);
      return;
    }
    Portal.$('#view-label').textContent = company ? 'COMPANY VIEW' : 'SUPPLIER QUOTATIONS';
    if (quotationNumber) {
      Portal.$('#page-title').textContent = 'Quotation Details';
      Portal.$('#page-subtitle').textContent = `Supplier quotation ${quotationNumber}`;
      content.innerHTML = `<div class="rfq-toolbar"><button type="button" class="button-secondary" data-quotation-back>‹ &nbsp;Back to Quotations</button></div><p class="rfq-message" data-quotation-message role="status" aria-live="polite">Loading quotation details…</p><div data-quotation-detail></div>`;
      content.querySelector('[data-quotation-back]').addEventListener('click', back);
      fetchData(quotationNumber, {}, company).then(({ header, items }) => {
        const detail = content.querySelector('[data-quotation-detail]');
        if (!detail) return;
        detail.innerHTML = `<section class="card rfq-card"><div class="rfq-detail-heading"><div><h2>Quotation ${esc(value(header.SupplierQuotation))}</h2><p>Request for Quotation ${esc(value(header.RequestForQuotation))}</p></div><span class="rfq-state">${esc(statusText(header.QTNLifecycleStatus))}</span></div><div class="rfq-meta-grid">${company ? `<div><span>Supplier</span><strong>${esc(value(header.Supplier))}</strong></div>` : ''}<div><span>Quotation Number</span><strong>${esc(value(header.SupplierQuotation))}</strong></div><div><span>Status</span><strong>${esc(statusText(header.QTNLifecycleStatus))} (${esc(value(header.QTNLifecycleStatus))})</strong></div><div><span>Currency</span><strong>${esc(value(header.DocumentCurrency))}</strong></div><div><span>Created</span><strong>${esc(dateValue(header.CreationDate))}</strong></div><div><span>Submission Date</span><strong>${esc(dateValue(header.QuotationSubmissionDate))}</strong></div><div><span>Latest Submission Date</span><strong>${esc(dateValue(header.QuotationLatestSubmissionDate))}</strong></div><div><span>Valid Until</span><strong>${esc(dateValue(header.BindingPeriodValidityEndDate))}</strong></div></div></section><section class="card rfq-card"><div class="rfq-card-heading"><h2>Quotation Items</h2><span>${items.length} item${items.length === 1 ? '' : 's'}</span></div>${renderItems(items)}</section>`;
        content.querySelector('[data-quotation-message]').textContent = '';
      }).catch(error => { const message = content.querySelector('[data-quotation-message]'); showError(message, error); });
      return;
    }
    Portal.$('#page-title').textContent = title;
    Portal.$('#page-subtitle').textContent = revision ? 'Quotations In Preparation' : company ? 'Supplier quotations in SAP' : 'Supplier quotations created from your RFQ invitations';
    content.innerHTML = `<div class="rfq-toolbar"><button type="button" class="button-secondary" data-quotation-back>‹ &nbsp;Return to RFQs & Quotes</button><button type="button" class="button-secondary" data-quotation-refresh>Refresh</button></div><section class="card rfq-card rfq-list-card"><div class="rfq-list-heading"><div><h2>${company ? 'Supplier Quotations' : 'Your Supplier Quotations'}</h2><p>${revision ? 'Open a quotation to edit it.' : 'Open a row to view SAP quotation header and item details.'}</p></div></div><p class="rfq-message" data-quotation-message role="status" aria-live="polite">Loading quotations…</p><div class="rfq-table-wrap"><table class="table rfq-table quotation-list-table"><thead><tr><th>Quotation</th><th>RFQ</th>${company ? '<th>Supplier</th>' : ''}<th>Status</th><th>Currency</th><th>Created</th><th>Submission Date</th>${revision ? '' : '<th>Items</th>'}<th></th></tr></thead><tbody data-quotation-rows></tbody></table></div></section>`;
    content.querySelector('[data-quotation-back]').addEventListener('click', back);
    content.querySelector('[data-quotation-refresh]').addEventListener('click', showList);
    fetchData('', revision ? { mode: 'revise' } : {}, company).then(({ results = [] }) => {
      const body = content.querySelector('[data-quotation-rows]');
      if (!body) return;
      body.innerHTML = results.length ? results.slice().sort((a, b) => String(b.CreationDate || '').localeCompare(String(a.CreationDate || ''))).map(header => `<tr data-quotation-row="${esc(header.SupplierQuotation)}"><td><strong>${esc(value(header.SupplierQuotation))}</strong></td><td>${esc(value(header.RequestForQuotation))}</td>${company ? `<td>${esc(value(header.Supplier))}</td>` : ''}<td><span class="rfq-state">${esc(statusText(header.QTNLifecycleStatus))}</span></td><td>${esc(value(header.DocumentCurrency))}</td><td>${esc(dateValue(header.CreationDate))}</td><td>${esc(dateValue(header.QuotationSubmissionDate))}</td>${revision ? '' : `<td>${header.itemCount ?? (header.items || []).length}</td>`}<td><button type="button" class="rfq-open" aria-label="Open quotation ${esc(value(header.SupplierQuotation))}">›</button></td></tr>`).join('') : `<tr><td colspan="${company ? 9 : revision ? 7 : 8}" class="rfq-empty">${revision ? 'No quotations are In Preparation.' : 'No supplier quotations found.'}</td></tr>`;
      content.querySelector('[data-quotation-message]').textContent = `${results.length} quotation${results.length === 1 ? '' : 's'} found.`;
      const open = row => { const number = row?.dataset.quotationRow; if (!number) return; Portal.setRoute('rfq', title, number); render(content, revision ? back : showList, number, revision, company); };
      body.querySelectorAll('tr[data-quotation-row]').forEach(row => { row.addEventListener('click', event => { if (!event.target.closest('button,a,input,select,textarea,label')) open(row); }); row.querySelector('.rfq-open')?.addEventListener('click', () => open(row)); });
    }).catch(error => { const message = content.querySelector('[data-quotation-message]'); showError(message, error); });
  }
  window.QuotationTracking = { render, fetchData, statusText };
})();
