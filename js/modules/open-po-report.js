(() => {
  const schema = window.OPEN_PO_SCHEMA;
  const esc = Portal.escapeHtml;
  const headerFields = schema.OpenPOHeader;
  const suggestionFields = headerFields.slice(0, 6);
  const defaultFilters = ['PurchaseOrder', 'PurchaseOrderType', 'CompanyCode', 'PurchasingOrganization', 'PurchasingGroup', 'Supplier', 'PurchaseOrderDate', 'PaymentTerms', 'PurchasingProcessingStatus', 'CreationDate', 'CreatedByUser'];
  const multiSelectOptions = {
    PurchaseOrderType: [
      ['NB2', 'Enh.Ret.to Supplier'],
      ['NBTM', 'Transport Services'],
      ['NBIC', 'IC SiT STO'],
      ['UB', 'Stock Transp. Order'],
      ['UD', 'StockTranspOrderDel'],
      ['NB', 'Standard PO']
    ],
    PurchasingProcessingStatus: [
      ['01', 'Version in process'],
      ['02', 'Active'],
      ['03', 'In release'],
      ['04', 'Partially released'],
      ['05', 'Release completed'],
      ['08', 'Rejected'],
      ['11', 'In Distribution'],
      ['12', 'Error in Distribution'],
      ['13', 'Distributed'],
      ['14', 'In Preparation']
    ]
  };
  function createReport(title, headerEntity, itemEntity) {
    return {
      title, headerEntity, itemEntity,
      state: { page: 0, filters: {}, visibleFilters: new Set(defaultFilters), exactPo: '', overdue: false }
    };
  }
  const openReport = createReport('Open PO Report', 'OpenPOHeader', 'OpenPOItem');
  const allReport = createReport('View / Download PO', 'AllPOHeader', 'AllPOItem');
  const acknowledgementReport = createReport('PO Acknowledgement', 'OpenPOHeader', 'OpenPOItem');
  const pageSize = 50;
  const literal = value => `'${String(value).replace(/'/g, "''")}'`;
  const field = (entity, name) => schema[entity].find(entry => entry.name === name);

  const selectionLabel = values => values.length ? values.join(', ') : 'All';

  function filterInput({ name, type, label }, state) {
    const hidden = state.visibleFilters.has(name) ? '' : 'hidden';
    const options = multiSelectOptions[name];
    if (options) {
      const selected = state.filters[name] || [];
      return `<div class="po-multi-filter" data-po-filter="${name}" ${hidden}>
        <span id="po-label-${name}">${esc(label)}</span>
        <details name="po-filter-options">
          <summary class="form-control" aria-labelledby="po-label-${name} po-selection-${name}"><span id="po-selection-${name}" data-po-selection>${esc(selectionLabel(selected))}</span></summary>
          <div class="po-multi-options" role="group" aria-labelledby="po-label-${name}">
            ${options.map(([code, description]) => `<label><input type="checkbox" name="${name}" value="${esc(code)}" ${selected.includes(code) ? 'checked' : ''}> <span>${esc(code)} · ${esc(description)}</span></label>`).join('')}
          </div>
        </details>
      </div>`;
    }
    const value = esc(state.filters[name] || '');
    if (name === 'PurchaseOrder') return `<div class="po-number-filter" data-po-filter="${name}" ${hidden}>
      <label>PO Number<input class="form-control" name="${name}" value="${value}" maxlength="10" autocomplete="off" role="combobox" aria-autocomplete="list" aria-haspopup="grid" aria-expanded="false" aria-controls="po-number-suggestions"></label>
      <div class="po-suggestion-panel" hidden><div id="po-number-suggestions" role="grid" aria-label="PO number suggestions"></div><div data-po-suggestion-message role="status"></div></div>
    </div>`;
    const attributes = {
      'Edm.Date': 'type="date"',
      'Edm.Int32': 'type="number" min="0" max="2147483647" step="1"',
      'Edm.Byte': 'type="number" min="0" max="255" step="1"',
      'Edm.Decimal': 'type="text" inputmode="decimal" pattern="-?[0-9]+([.][0-9]+)?" title="Enter a decimal number, for example 125.50"'
    };
    return `<label data-po-filter="${name}" ${hidden}>${esc(label)}<input class="form-control" name="${name}" value="${value}" ${attributes[type] || 'type="text"'}></label>`;
  }

  function headerFilter(state) {
    const filters = headerFields.flatMap(({ name, type }) => {
      const value = state.filters[name];
      if (!value) return [];
      if (Array.isArray(value)) return [`(${value.map(code => `${name} eq ${literal(code)}`).join(' or ')})`];
      if (name === 'PurchaseOrder' && value !== state.exactPo) return [`contains(PurchaseOrder,${literal(value)})`];
      const operand = type === 'Edm.String' ? literal(value) : ['Edm.Byte', 'Edm.Int32'].includes(type) ? String(Number(value)) : value;
      return [`${name} eq ${operand}`];
    });
    if (state.overdue) filters.push('NumberOfOverdueItems gt 0');
    return filters.join(' and ');
  }

  function setupPoSuggestions(form, { state, headerEntity }) {
    const input = form.elements.PurchaseOrder;
    const list = form.querySelector('#po-number-suggestions');
    const panel = list.parentElement;
    const status = panel.querySelector('[data-po-suggestion-message]');
    let timer, controller, selected = -1;
    let exactPo = state.exactPo;

    function close() {
      clearTimeout(timer);
      controller?.abort();
      selected = -1;
      panel.hidden = true;
      list.replaceChildren();
      status.textContent = '';
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }

    function pick(row) {
      input.value = exactPo = row.dataset.poSuggestion;
      close();
    }

    async function suggest(value) {
      if (!input.isConnected) return;
      const search = new AbortController();
      controller = search;
      panel.hidden = false;
      status.textContent = 'Searching purchase orders…';
      const params = new URLSearchParams({ $filter: `contains(PurchaseOrder,${literal(value)})`, $orderby: 'PurchaseOrder desc', $top: '10' });
      try {
        const data = await request(`/api/open-po/${headerEntity}?${params}`, search.signal);
        if (search.signal.aborted || !input.isConnected) return;
        const rows = data.value || [];
        status.textContent = rows.length ? '' : 'No matching purchase orders found.';
        if (!rows.length) return;
        list.innerHTML = `<table class="rfq-comparison-suggestion-table" role="presentation"><thead><tr role="row">${suggestionFields.map(({ label }) => `<th role="columnheader">${esc(label)}</th>`).join('')}</tr></thead><tbody>${rows.map((row, index) => `<tr class="rfq-comparison-suggestion-row" id="po-suggestion-${index}" role="row" aria-selected="false" data-po-suggestion="${esc(row.PurchaseOrder)}">${suggestionFields.map(definition => `<td role="gridcell">${esc(format(row[definition.name], definition))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
        input.setAttribute('aria-expanded', 'true');
      } catch (error) {
        if (!search.signal.aborted && input.isConnected) status.textContent = `Could not load PO suggestions: ${error.message}`;
      }
    }

    function schedule() {
      close();
      const value = input.value.trim();
      if (value && value !== exactPo) timer = setTimeout(() => suggest(value), 250);
    }

    input.addEventListener('input', () => { exactPo = ''; schedule(); });
    input.addEventListener('focus', schedule);
    input.addEventListener('blur', close);
    list.addEventListener('mousedown', event => event.preventDefault());
    list.addEventListener('click', event => {
      const row = event.target.closest('[data-po-suggestion]');
      if (row) pick(row);
    });
    input.addEventListener('keydown', event => {
      const rows = list.querySelectorAll('[data-po-suggestion]');
      if (event.key === 'Escape') close();
      else if (rows.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        rows[selected]?.setAttribute('aria-selected', 'false');
        const last = rows.length - 1;
        selected = event.key === 'ArrowDown' ? (selected >= last ? 0 : selected + 1) : (selected <= 0 ? last : selected - 1);
        const row = rows[selected];
        row.setAttribute('aria-selected', 'true');
        input.setAttribute('aria-activedescendant', row.id);
        row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } else if (event.key === 'Enter' && rows[selected]) {
        event.preventDefault();
        pick(rows[selected]);
      }
    });
    return { close, selectedPo: () => exactPo };
  }

  function format(value, definition) {
    if (value === null || value === undefined || value === '') return '—';
    if (definition?.type === 'Edm.Boolean') return value ? 'Yes' : 'No';
    if (definition?.type === 'Edm.Decimal' && Number.isFinite(Number(value))) return new Intl.NumberFormat('en-IN', { minimumFractionDigits: /Value$|Amount$/.test(definition.name) ? 2 : 0, maximumFractionDigits: 6 }).format(Number(value));
    if (definition?.type === 'Edm.Date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
    if (definition?.name === 'DeliveryIsOverdue') return value === 'X' ? 'Yes' : 'No';
    if (['DeliveryStatus', 'InvoiceStatus'].includes(definition?.name)) return `${value} · ${{ 1: 'None', 2: 'Partial', 3: 'Complete' }[value] || 'Unknown'}`;
    return String(value);
  }

  async function request(path, signal) {
    if (!path.startsWith('/api/open-po/')) throw new Error('Invalid report continuation URL.');
    const token = new URLSearchParams(location.search).get('token');
    const inboxAccess = location.hash.toLowerCase().includes('/po/po-inbox');
    if (inboxAccess) {
      const requestUrl = new URL(path, location.origin);
      requestUrl.searchParams.set('poInbox', 'true');
      path = requestUrl.pathname + requestUrl.search;
    }
    const response = await fetch(path, { headers: { Accept: 'application/json', ...(inboxAccess ? { 'X-PO-Inbox-Access': 'true' } : {}), ...(token ? { 'X-Supplier-Access-Token': token } : {}) }, signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message?.value || data.error?.message || data.error || `SAP returned HTTP ${response.status}.`);
    return data;
  }

  async function allRows(entity, po, signal) {
    const params = new URLSearchParams({ $filter: `PurchaseOrder eq ${literal(po)}`, $top: '100', $count: 'true', $orderby: 'PurchaseOrderItem' });
    let path = `/api/open-po/${entity}?${params}`;
    const result = [], visited = new Set();
    let total;
    while (path) {
      if (visited.has(path)) throw new Error('SAP repeated a report page. Please retry.');
      visited.add(path);
      const data = await request(path, signal);
      if (data['@odata.count'] !== undefined) total = Number(data['@odata.count']);
      result.push(...(data.value || []));
      path = data['@odata.nextLink'] || '';
      if (!path && (Number.isFinite(total) ? result.length < total : data.value?.length === 100)) {
        params.set('$skip', String(result.length));
        path = `/api/open-po/${entity}?${params}`;
      }
    }
    return result;
  }

  function values(entity, row, fields = schema[entity]) {
    return `<dl class="po-field-grid">${fields.map(definition => `<div data-po-field="${esc(entity)}.${esc(definition.name)}"><dt>${esc(definition.label)}</dt><dd>${esc(format(row[definition.name], definition))}</dd></div>`).join('')}</dl>`;
  }

  function summaryDetails(entity, rows) {
    if (!rows.length) return '<p class="po-empty">No records returned for this PO.</p>';
    return rows.map(row => `<section class="po-summary-record"><h3>Item ${esc(row.PurchaseOrderItem)}</h3>${values(entity, row)}</section>`).join('');
  }

  function itemDetails(row) {
    const groups = [
      ['Identity and purchasing', ['PurchaseOrder', 'PurchaseOrderItem', 'PurchaseOrderType', 'CompanyCode', 'PurchasingOrganization', 'PurchasingGroup', 'Supplier', 'PurchaseOrderDate', 'CreationDate', 'CreatedByUser', 'PaymentTerms', 'IncotermsClassification', 'PurchasingProcessingStatus']],
      ['Material and account assignment', ['PurchaseOrderItemText', 'PurchasingDocumentDeletionCode', 'Material', 'MaterialGroup', 'SupplierMaterialNumber', 'ManufacturerMaterial', 'ProductType', 'Plant', 'StorageLocation', 'AccountAssignmentCategory', 'MultipleAcctAssgmtDistribution', 'PartialInvoiceDistribution', 'TaxCode', 'PurchaseContract', 'PurchaseContractItem', 'PurchaseRequisition', 'PurchaseRequisitionItem', 'RequisitionerName', 'RequirementTracking', 'Subcontractor']],
      ['Delivery and invoice controls', ['IsFinallyInvoiced', 'IsCompletelyDelivered', 'GoodsReceiptIsExpected', 'GoodsReceiptIsNonValuated', 'InvoiceIsExpected', 'InvoiceIsGoodsReceiptBased', 'IsReturnsItem', 'OverdelivTolrtdLmtRatioInPct', 'UnderdelivTolrtdLmtRatioInPct', 'UnlimitedOverdeliveryIsAllowed', 'DeliveryIsOverdue', 'DeliveryStatus', 'InvoiceStatus']],
      ['Quantities and schedules', ['PurchaseOrderQuantityUnit', 'OrderPriceUnit', 'OrderQuantity', 'DeliveredQuantity', 'QuantityToBeDelivered', 'InvoicedQuantity', 'QuantityToBeInvoiced', 'NumberOfScheduleLines', 'NextScheduleLineDate', 'LastScheduleLineDate', 'ScheduledQuantity']],
      ['Prices and values', ['DocumentCurrency', 'NetPriceAmount', 'NetPriceQuantity', 'NetOrderValue', 'GrossAmount', 'DeliveredValue', 'ValueToBeDelivered', 'InvoicedValue', 'ValueToBeInvoiced']]
    ];
    const used = new Set(groups.flatMap(([, names]) => names));
    const extra = schema.OpenPOItem.filter(definition => !used.has(definition.name)).map(definition => definition.name);
    if (extra.length) groups.push(['Additional details', extra]);
    return `<details class="po-item"><summary><span><strong>Item ${esc(row.PurchaseOrderItem)}</strong><span>${esc(row.PurchaseOrderItemText || row.Material || 'Purchase order item')}</span></span><span>Open quantity <strong>${esc(format(row.QuantityToBeDelivered, field('OpenPOItem', 'QuantityToBeDelivered')))} ${esc(row.PurchaseOrderQuantityUnit || '')}</strong></span><span>Delivery <strong>${esc(format(row.NextScheduleLineDate, field('OpenPOItem', 'NextScheduleLineDate')))}</strong></span><span class="po-expand">View all fields</span></summary><div class="po-item-body">${groups.map(([title, names]) => `<section><h3>${esc(title)}</h3>${values('OpenPOItem', row, names.map(name => field('OpenPOItem', name)).filter(Boolean))}</section>`).join('')}</div></details>`;
  }

  function setupAcknowledgement(root, results) {
    const button = root.querySelector('[data-po-acknowledge]');
    const dialog = root.querySelector('[data-po-ack-dialog]');
    const form = dialog.querySelector('form');
    const review = dialog.querySelector('[data-po-ack-review]');
    const confirmation = dialog.querySelector('[data-po-ack-confirmation]');
    const message = confirmation.querySelector('[role="status"]');
    const selected = new Map();
    let pageOrders = new Map();

    function updateButton() {
      button.disabled = selected.size === 0;
      button.textContent = selected.size ? `Acknowledge (${selected.size})` : 'Acknowledge';
    }

    results.addEventListener('change', ({ target }) => {
      if (!target.matches('[data-po-select]')) return;
      const order = target.value;
      if (target.checked) selected.set(order, pageOrders.get(order));
      else selected.delete(order);
      updateButton();
    });

    button.onclick = () => {
      const date = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
      }).format(new Date());
      form.reset();
      review.hidden = false;
      confirmation.hidden = true;
      message.textContent = '';
      dialog.querySelector('tbody').innerHTML = [...selected.values()].map(row => `<tr>
        <td>${esc(row.PurchaseOrder)}</td><td>${esc(format(row.PurchaseOrderType))}</td><td>${esc(format(row.CompanyCode))}</td>
        <td><input class="form-control" type="date" value="${date}" aria-label="Acknowledgement date for PO ${esc(row.PurchaseOrder)}" required></td>
      </tr>`).join('');
      dialog.showModal();
    };

    form.addEventListener('submit', event => {
      if (event.submitter?.value !== 'acknowledge') return;
      event.preventDefault();
      review.hidden = true;
      confirmation.hidden = false;
      message.textContent = 'Acknowledgement review complete.';
      confirmation.querySelector('button').focus();
    });

    dialog.addEventListener('close', () => {
      selected.clear();
      results.querySelectorAll('[data-po-select]:checked').forEach(checkbox => { checkbox.checked = false; });
      updateButton();
    });

    return {
      setRows(rows) { pageOrders = new Map(rows.map(row => [String(row.PurchaseOrder), row])); },
      checkbox(row) {
        const order = esc(row.PurchaseOrder);
        return `<td class="po-selection"><input type="checkbox" data-po-select value="${order}" aria-label="Select PO ${order}" ${selected.has(String(row.PurchaseOrder)) ? 'checked' : ''}></td>`;
      }
    };
  }

  async function render(content, back, recordId = '', report = openReport) {
    const { state, title, headerEntity } = report;
    const allOrders = report === allReport;
    const canAcknowledge = report === acknowledgementReport;
    const listName = allOrders ? 'Purchase orders' : 'Open purchase orders';
    const orderName = allOrders ? 'purchase order' : 'open purchase order';
    if (new URLSearchParams(location.search).has('token')) {
      content.innerHTML = `<p role="alert">${esc(title)} is available only in company view.</p>`;
      return;
    }
    if (recordId && !canAcknowledge) return renderDetails(content, back, recordId, { report });
    Portal.setRoute('po', title);
    Portal.$('#page-title').textContent = title;
    Portal.$('#page-subtitle').textContent = allOrders ? 'Browse purchase orders and view item details' : 'Outstanding deliveries and invoices across purchase orders';
    Portal.$('#view-label').textContent = 'COMPANY VIEW';
    content.innerHTML = `<section class="po-report po-list">
      <form class="card po-filters">
        <div class="po-filter-fields">${headerFields.map(definition => filterInput(definition, state)).join('')}</div>
        <div class="po-filter-actions">
          <label class="po-check"><input type="checkbox" name="overdue" ${state.overdue ? 'checked' : ''}> Overdue items only</label>
          <div class="po-filter-buttons">
            <button class="button-primary" type="submit">Go</button>
            <button class="button-secondary" type="button" data-po-refresh>Refresh</button>
            <button class="button-secondary" type="button" data-po-clear>Clear</button>
            <button class="button-secondary po-filter-settings" type="button" data-po-settings aria-label="Adapt Filters" title="Adapt Filters" aria-haspopup="dialog"><span aria-hidden="true">⚙</span></button>
            ${canAcknowledge ? '<button class="button-primary" type="button" data-po-acknowledge aria-haspopup="dialog" disabled>Acknowledge</button>' : ''}
          </div>
        </div>
      </form>
      <dialog class="po-filter-dialog" aria-labelledby="po-filter-title">
        <form method="dialog">
          <h2 id="po-filter-title">Adapt Filters</h2>
          <div class="po-filter-options">${headerFields.map(({ name, label }) => `<label><input type="checkbox" value="${name}"> ${esc(name === 'PurchaseOrder' ? 'PO Number' : label)}</label>`).join('')}</div>
          <div class="po-filter-actions"><button class="button-secondary" value="cancel" autofocus>Cancel</button><button class="button-primary" value="apply">Apply</button></div>
        </form>
      </dialog>
      ${canAcknowledge ? `<dialog class="po-filter-dialog po-ack-dialog" data-po-ack-dialog aria-labelledby="po-ack-title">
        <form method="dialog">
          <h2 id="po-ack-title">Acknowledge purchase orders</h2>
          <div class="po-ack-review" data-po-ack-review>
            <div class="po-ack-table-scroll" tabindex="0" role="region" aria-label="Selected purchase orders">
              <table class="table po-table">
                <thead><tr><th scope="col">PO Number</th><th scope="col">Purchase Order Type</th><th scope="col">Company Code</th><th scope="col">Date of Acknowledgement</th></tr></thead>
                <tbody></tbody>
              </table>
            </div>
            <label for="po-ack-remarks">Remarks for all selected POs</label>
            <textarea id="po-ack-remarks" class="form-control" rows="5"></textarea>
            <div class="po-filter-actions"><button class="button-secondary" value="cancel" formnovalidate autofocus>Cancel</button><button class="button-primary" value="acknowledge">Acknowledge</button></div>
          </div>
          <div data-po-ack-confirmation hidden>
            <p role="status"></p>
            <div class="po-filter-actions"><button class="button-primary" value="close">Close</button></div>
          </div>
        </form>
      </dialog>` : ''}
      <p class="po-message" role="status" aria-live="polite">Loading ${orderName}s…</p>
      <section class="card po-results" aria-label="${listName}"></section>
      <div class="po-pagination"><button class="button-secondary" data-po-prev>Previous</button><span data-po-page></span><button class="button-secondary" data-po-next>Next</button></div>
    </section>`;
    const root = content.firstElementChild;
    const form = root.querySelector('.po-filters');
    const suggestions = setupPoSuggestions(form, report);
    const dialog = root.querySelector('dialog');
    const options = [...dialog.querySelectorAll('input')];
    const controls = [...form.querySelectorAll('[data-po-filter]')];
    const dropdowns = [...form.querySelectorAll('.po-multi-filter details')];
    const results = root.querySelector('.po-results');
    const acknowledgement = canAcknowledge ? setupAcknowledgement(root, results) : null;
    let controller;

    function syncFilterVisibility() {
      controls.forEach(control => {
        control.hidden = !state.visibleFilters.has(control.dataset.poFilter);
        control.querySelectorAll('input').forEach(input => { input.disabled = control.hidden; });
      });
    }
    syncFilterVisibility();

    function updateSelection(dropdown) {
      const values = [...dropdown.querySelectorAll('input:checked')].map(input => input.value);
      dropdown.querySelector('[data-po-selection]').textContent = selectionLabel(values);
    }

    dropdowns.forEach(dropdown => {
      dropdown.addEventListener('change', () => updateSelection(dropdown));
      dropdown.addEventListener('keydown', event => {
        if (event.key === 'Escape' && dropdown.open) {
          dropdown.open = false;
          dropdown.querySelector('summary').focus();
        }
      });
    });
    root.addEventListener('click', event => {
      dropdowns.filter(dropdown => dropdown.open && !dropdown.contains(event.target))
        .forEach(dropdown => { dropdown.open = false; });
    });

    root.querySelector('[data-po-settings]').onclick = () => {
      dialog.returnValue = '';
      options.forEach(option => { option.checked = state.visibleFilters.has(option.value); });
      dialog.showModal();
    };
    dialog.addEventListener('close', () => {
      if (dialog.returnValue !== 'apply' || !root.isConnected) return;
      state.visibleFilters = new Set(options.filter(option => option.checked).map(option => option.value));
      syncFilterVisibility();
      let removedActiveFilter = false;
      controls.filter(control => control.hidden).forEach(control => {
        const name = control.dataset.poFilter;
        if (state.filters[name]) removedActiveFilter = true;
        delete state.filters[name];
        if (multiSelectOptions[name]) {
          control.querySelectorAll('input').forEach(input => { input.checked = false; });
          const dropdown = control.querySelector('details');
          dropdown.open = false;
          updateSelection(dropdown);
        } else {
          control.querySelector('input').value = '';
        }
        if (name === 'PurchaseOrder') state.exactPo = '';
      });
      if (removedActiveFilter) {
        state.page = 0;
        load();
      }
    });

    if (!canAcknowledge) results.addEventListener('click', event => {
      const open = event.target.closest('tr')?.querySelector('[data-po-number]');
      if (open) {
        controller?.abort();
        suggestions.close();
        renderDetails(content, back, open.dataset.poNumber, { report });
      }
    });
    Portal.setPageBack(back, 'Return to POs');
    async function load() {
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      const params = new URLSearchParams({ $top: String(pageSize), $skip: String(state.page * pageSize), $count: 'true', $orderby: 'PurchaseOrderDate desc,PurchaseOrder desc' });
      const filter = headerFilter(state);
      if (filter) params.set('$filter', filter);
      const message = root.querySelector('.po-message');
      message.textContent = `Loading ${orderName}s…`;
      root.querySelectorAll('.po-pagination button').forEach(button => button.disabled = true);
      try {
        const data = await request(`/api/open-po/${headerEntity}?${params}`, signal);
        if (signal.aborted || !root.isConnected) return;
        const rows = data.value || [], count = data['@odata.count'];
        acknowledgement?.setRows(rows);
        const instruction = canAcknowledge ? 'Select purchase orders to acknowledge.' : 'Select a PO to view all details.';
        message.textContent = `${count === undefined ? rows.length : count} ${orderName}${Number(count ?? rows.length) === 1 ? '' : 's'}${state.overdue ? ' with overdue items' : ''}. ${instruction}`;
        results.innerHTML = rows.length ? `<div class="po-table-scroll" tabindex="0" role="region" aria-label="${listName}">
          <table class="table po-table po-header-table${canAcknowledge ? '' : ' po-navigable-table'}">
            <thead><tr>${canAcknowledge ? '<th scope="col" class="po-selection"><span class="visually-hidden">Select</span></th>' : ''}${headerFields.map(({ label }) => `<th scope="col">${esc(label)}</th>`).join('')}${canAcknowledge ? '' : '<th scope="col" class="po-row-action"><span class="visually-hidden">Open purchase order</span></th>'}</tr></thead>
            <tbody>${rows.map(row => `<tr>${acknowledgement?.checkbox(row) || ''}${headerFields.map(definition => `<td>${definition.name === 'NumberOfOverdueItems' && Number(row[definition.name]) > 0 ? `<span class="po-overdue">${esc(row[definition.name])} overdue</span>` : esc(format(row[definition.name], definition))}</td>`).join('')}
              ${canAcknowledge ? '' : `<td class="po-row-action"><button type="button" class="rfq-open" data-po-number="${esc(row.PurchaseOrder)}" aria-label="Open purchase order ${esc(row.PurchaseOrder)}"><span aria-hidden="true">›</span></button></td>`}</tr>`).join('')}</tbody>
          </table>
        </div>` : `<p class="po-empty">No ${orderName}s match these filters.</p>`;
        root.querySelector('[data-po-page]').textContent = `Page ${state.page + 1}${count === undefined ? '' : ` of ${Math.max(1, Math.ceil(Number(count) / pageSize))}`}`;
        root.querySelector('[data-po-prev]').disabled = state.page === 0;
        root.querySelector('[data-po-next]').disabled = count === undefined ? rows.length < pageSize : (state.page + 1) * pageSize >= Number(count);
      } catch (error) {
        if (signal.aborted || !root.isConnected) return;
        message.textContent = `Could not load ${orderName}s: ${error.message}`;
        results.innerHTML = '<p class="po-empty">Use Refresh to retry.</p>';
      }
    }
    form.onsubmit = event => {
      event.preventDefault();
      suggestions.close();
      dropdowns.forEach(dropdown => { dropdown.open = false; });
      const data = new FormData(form);
      state.filters = Object.fromEntries(headerFields.flatMap(({ name }) => {
        const values = data.getAll(name);
        if (multiSelectOptions[name]) return values.length ? [[name, values]] : [];
        const value = values[0]?.trim();
        return value ? [[name, value]] : [];
      }));
      state.exactPo = state.filters.PurchaseOrder === suggestions.selectedPo() ? suggestions.selectedPo() : '';
      state.overdue = form.elements.overdue.checked;
      state.page = 0;
      load();
    };
    root.querySelector('[data-po-clear]').onclick = () => {
      controller?.abort();
      suggestions.close();
      Object.assign(state, { page: 0, filters: {}, exactPo: '', overdue: false });
      render(content, back, '', report);
    };
    root.querySelector('[data-po-refresh]').onclick = load;
    root.querySelector('[data-po-prev]').onclick = () => { state.page--; load(); };
    root.querySelector('[data-po-next]').onclick = () => { state.page++; load(); };
    await load();
  }

  async function renderDetails(content, back, po, options = {}) {
    const { report = openReport } = options;
    const { headerEntity, itemEntity } = report;
    const allOrders = report === allReport;
    Portal.setRoute('po', options.routeTitle || report.title, po);
    Portal.$('#page-title').textContent = `Purchase Order ${po}`;
    Portal.$('#page-subtitle').textContent = allOrders ? 'Order header, items, and item-level delivery and invoice details' : 'Header, items, receipt / invoice totals and schedule summaries';
    const inboxRecords = Array.isArray(options.inboxRecords) ? options.inboxRecords : [];
    content.innerHTML = `<section class="po-report po-detail"><div class="po-toolbar"><button class="button-secondary" data-po-retry>Refresh details</button></div><p class="po-message" role="status" aria-live="polite">Loading purchase order details…</p>${inboxRecords.length ? `<section class="card po-section"><div class="po-section-heading"><h2>RFQ email matches</h2><span>${inboxRecords.length} invitation${inboxRecords.length === 1 ? '' : 's'}</span></div><div class="po-table-scroll" tabindex="0" role="region" aria-label="RFQ email matches"><table class="table po-table"><thead><tr><th>RFQ</th><th>Supplier</th><th>Email</th><th>Email sent</th><th>Date</th><th>Time</th></tr></thead><tbody>${inboxRecords.map(row => `<tr><td>${esc(row.RFQNumber)}</td><td>${esc(row.SupplierName || row.Supplier)}</td><td>${esc(row.SupplierEmail)}</td><td>${esc(row.EmailSent)}</td><td>${esc(format(row.LastEmailSentOnDate, { type: 'Edm.Date' }))}</td><td>${esc(row.LastEmailSentatTime || '—')}</td></tr>`).join('')}</tbody></table></div></section>` : ''}<div data-po-sections></div></section>`;
    const root = content.firstElementChild;
    Portal.setPageBack(options.list || (() => render(content, back, '', report)), options.listLabel || (allOrders ? 'Purchase order list' : 'Open PO list'));
    root.querySelector('[data-po-retry]').onclick = () => renderDetails(content, back, po, options);
    const definitions = [[headerEntity, 'Order overview'], [itemEntity, 'Purchase order items']];
    if (!allOrders) definitions.push(['OpenPOItemHistorySum', 'Goods receipt and invoice totals'], ['OpenPOItemScheduleSum', 'Schedule summaries']);
    const results = await Promise.allSettled(definitions.map(([entity]) => entity === headerEntity
      ? request(`/api/open-po/${entity}?${new URLSearchParams({ $filter: `PurchaseOrder eq ${literal(po)}`, $top: '1' })}`).then(data => data.value || [])
      : allRows(entity, po)));
    if (!root.isConnected) return;
    const failures = results.filter(result => result.status === 'rejected').length;
    const missingHeader = allOrders ? 'This PO was not found in the purchase order list. Available items are shown below.' : 'This PO is no longer in the open order list. Available related records are shown below.';
    root.querySelector('.po-message').textContent = failures ? `${failures} section(s) could not load. Refresh details to retry.` : results[0].value.length ? 'All available fields are shown below. Expand an item to see its complete details.' : missingHeader;
    root.querySelector('[data-po-sections]').innerHTML = definitions.map(([entity, title], index) => {
      const result = results[index];
      if (result.status === 'rejected') return `<section class="card po-section"><h2>${esc(title)}</h2><p class="po-error" role="alert">${esc(result.reason.message)}</p></section>`;
      const rows = result.value;
      let body;
      if (entity === headerEntity) body = rows.map(row => values(entity, row, headerFields)).join('') || '<p class="po-empty">No PO header found.</p>';
      else if (entity === itemEntity) body = rows.map(itemDetails).join('') || '<p class="po-empty">No items returned.</p>';
      else body = summaryDetails(entity, rows);
      return `<section class="card po-section"><div class="po-section-heading"><h2>${esc(title)}</h2><span>${rows.length} record${rows.length === 1 ? '' : 's'}</span></div>${body}</section>`;
    }).join('');
  }
  window.OpenPoReport = {
    render, renderDetails,
    renderAll: (content, back, recordId) => render(content, back, recordId, allReport),
    renderAcknowledgement: (content, back, recordId) => render(content, back, recordId, acknowledgementReport)
  };
})();
