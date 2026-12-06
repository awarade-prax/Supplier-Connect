(() => {
  const esc = Portal.escapeHtml;
  const display = value => esc(value || '—');

  function table(title, columns, rows, empty) {
    return `<section class="card approval-list-card p-3 mb-3"><h2 class="h5">${esc(title)}</h2>
      <div class="rfq-table-wrap" tabindex="0" role="region" aria-label="${esc(title)}">
        <table class="table rfq-table"><thead><tr>${columns.map(label => `<th scope="col">${esc(label)}</th>`).join('')}</tr></thead>
        <tbody>${rows.length ? rows.map(row => `<tr>${row.map(value => `<td>${display(value)}</td>`).join('')}</tr>`).join('')
          : `<tr><td colspan="${columns.length}">${esc(empty)}</td></tr>`}</tbody></table>
      </div></section>`;
  }

  function approvals(title, rows, comment) {
    const decisions = { '01': 'Sent Back', '02': 'Approved', '03': 'Rejected' };
    const sorted = [...rows].sort((a, b) => String(b.ActionID || '').localeCompare(String(a.ActionID || ''), undefined, { numeric: true }));
    return table(title, ['Action ID', 'Decision', 'Action Taken By', 'Action Taken On', 'Comment'],
      sorted.map(row => [row.ActionID, decisions[row.Status] || row.Status_Text || row.Status,
        row.ActionTakenBy, window.SupplierApprovals.dateFor(row.ActionTakenOn), row[comment]]), 'No approval actions recorded yet.');
  }

  function render(content, back, token, title) {
    const creation = title === 'Supplier Creation Status';
    Portal.$('#page-title').textContent = title;
    Portal.$('#page-subtitle').textContent = creation ? 'SAP supplier number and creation history' : 'Current status and approval history';
    Portal.$('#view-label').textContent = 'SUPPLIER REGISTRATION';
    content.innerHTML = `<div class="approval-toolbar"><button type="button" class="button-secondary" data-status-back>‹ &nbsp;Return to Supplier Registration</button>
      <button type="button" class="button-secondary" data-status-refresh>Refresh</button></div>
      <p class="approval-message" data-status-message role="status" aria-live="polite"></p><div data-status-results></div>`;
    const message = content.querySelector('[data-status-message]');
    const results = content.querySelector('[data-status-results]');
    const refresh = content.querySelector('[data-status-refresh]');
    content.querySelector('[data-status-back]').addEventListener('click', back);
    refresh.addEventListener('click', load);
    load();

    async function load() {
      refresh.disabled = true;
      message.textContent = 'Loading status from SAP…';
      try {
        const path = creation ? 'sap-creation-status' : 'onboarding-status';
        const response = await fetch(`/api/supplier/${path}`, { headers: { Accept: 'application/json', 'X-Supplier-Access-Token': token } });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
        const parent = data.onboarding;
        const status = window.SupplierApprovals.statusFor(parent);
        const creationRows = creation ? data.creation : [];
        const supplierNumbers = [...new Set(creationRows.map(row => row.SupplierNumber).filter(Boolean))];
        results.innerHTML = `<div class="approval-detail-summary card"><div>
          <div class="approval-detail-field"><span>Supplier</span><strong>${display(parent.SupplierName)}</strong></div>
          <div class="approval-detail-field"><span>Onboarding ID</span><strong>${display(parent.REQID || parent.ID)}</strong></div>
          ${creation ? `<div class="approval-detail-field"><span>SAP Supplier Number</span><strong>${display(supplierNumbers.join(', ') || 'Pending assignment')}</strong></div>` : ''}
          </div><span class="approval-status" data-status="${esc(parent.Status || '')}">${esc(status)}</span></div>
          ${creation ? table('SAP Creation Log', ['Business Partner', 'Supplier Number', 'Creation Status', 'Message'],
            creationRows.map(row => [row.BPNumber, row.SupplierNumber, row.PostingStatus_Text ||
              (row.ErrorMessage ? 'Needs Attention' : row.SupplierNumber ? 'Created in SAP' : 'Pending'), row.ErrorMessage]), 'No SAP creation record yet.')
          : approvals('Purchase Approval Log', data.purchase, 'PurchaseApprComment') +
            approvals('Finance Approval Log', data.finance, 'FinanceApprComment')}`;
        message.textContent = '';
      } catch (error) {
        results.replaceChildren();
        message.textContent = `Could not load status: ${error.message}`;
      } finally {
        refresh.disabled = false;
      }
    }
  }
  window.SupplierOnboardingStatus = { render };
})();
