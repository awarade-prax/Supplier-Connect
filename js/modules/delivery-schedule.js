(() => {
  const esc = Portal.escapeHtml;
  const fields = [
    ['DocumentNumber', 'Agreement / PO'], ['Type', 'Type'], ['LineItem', 'Line Item'],
    ['ScheduleLine', 'Schedule Line'], ['Document', 'Document'], ['Supplier', 'Supplier'],
    ['PurchasingOrganization', 'Purchasing Organization'], ['PurchasingGroup', 'Purchasing Group'],
    ['CompanyCode', 'Company Code'], ['Currency', 'Currency'], ['TargetValue', 'Target Value'],
    ['CreatedBy', 'Created By'], ['CreatedOn', 'Created On'], ['Material', 'Material'],
    ['Description', 'Material Description'], ['TargetQuantity', 'Target Quantity'], ['UOM', 'UoM'],
    ['CurrentOpenQuantity', 'Open Qty'], ['Plant', 'Plant'], ['DeliveryDate', 'Delivery Date'],
    ['ScheduleQuantity', 'Scheduled Qty'], ['ScheduleDeliveryDate', 'Scheduled Delivery Date'],
    ['CumulativeSchedQty', 'Cumulative Schedule Qty'], ['GRQuantity', 'GR Qty']
  ];
  const filterDefinitions = [
    ['DocumentNumber', 'Agreement / PO', 'suggestion'], ['Type', 'Type', 'text'],
    ['LineItem', 'Line Item', 'text'], ['ScheduleLine', 'Schedule Line', 'text'],
    ['Document', 'Document', 'text'], ['Supplier', 'Supplier', 'suggestion'],
    ['PurchasingOrganization', 'Purchasing Organization', 'text'], ['PurchasingGroup', 'Purchasing Group', 'text'],
    ['CompanyCode', 'Company Code', 'text'], ['Currency', 'Currency', 'text'], ['TargetValue', 'Target Value', 'number'],
    ['CreatedBy', 'Created By', 'text'], ['CreatedOn', 'Created On', 'date'], ['Material', 'Material', 'suggestion'],
    ['Description', 'Material Description', 'text'], ['TargetQuantity', 'Target Quantity', 'number'], ['UOM', 'UoM', 'text'],
    ['CurrentOpenQuantity', 'Open Qty', 'number'], ['Plant', 'Plant', 'text'], ['DeliveryDate', 'Delivery Date', 'date'],
    ['ScheduleQuantity', 'Scheduled Qty', 'number'], ['ScheduleDeliveryDate', 'Scheduled Delivery Date', 'date'],
    ['CumulativeSchedQty', 'Cumulative Schedule Qty', 'number'], ['GRQuantity', 'GR Qty', 'number']
  ].map(([key, label, type]) => ({ key, label, type }));
  const suggestionDefinitions = {
    DocumentNumber: {
      parameter: 'po', value: row => row.DocumentNumber,
      columns: [['DocumentNumber', 'Agreement / PO'], ['Type', 'Type'], ['CompanyCode', 'Company Code'], ['PurchasingOrganization', 'Purchasing Organization'], ['PurchasingGroup', 'Purchasing Group'], ['Supplier', 'Supplier']]
    },
    Supplier: {
      parameter: 'supplier', value: row => row.Supplier,
      columns: [['Supplier', 'Supplier'], ['DocumentNumber', 'Agreement / PO'], ['CompanyCode', 'Company Code'], ['PurchasingOrganization', 'Purchasing Organization'], ['PurchasingGroup', 'Purchasing Group']]
    },
    Material: {
      parameter: 'material', value: row => row.Material || row.Description,
      columns: [['Material', 'Material'], ['Description', 'Material Description'], ['DocumentNumber', 'Agreement / PO'], ['Plant', 'Plant'], ['DeliveryDate', 'Delivery Date']]
    }
  };
  const state = {
    rows: [], filters: {}, visibleFilters: new Set(['DocumentNumber', 'Supplier', 'Material', 'DeliveryDate']),
    loading: false, hasRun: false
  };
  const supplierToken = new URLSearchParams(location.search).get('token') || '';
  if (supplierToken) state.visibleFilters.delete('Supplier');
  const value = item => item === null || item === undefined || item === '' ? '—' : String(item);
  const normalized = item => String(item ?? '').toLowerCase().trim();
  const filterDefinition = key => filterDefinitions.find(definition => definition.key === key);
  const suggestionDefinition = key => suggestionDefinitions[key] || {
    value: row => row[key],
    columns: [[key, filterDefinition(key)?.label || key], ['DocumentNumber', 'Agreement / PO'], ['Supplier', 'Supplier'], ['Material', 'Material']]
  };

  function matchesFilter(row, key, raw) {
    if (!raw) return true;
    if (key === 'Material') return normalized(row.Material).includes(normalized(raw)) || normalized(row.Description).includes(normalized(raw));
    const definition = filterDefinition(key);
    const actual = row[key];
    if (definition?.type === 'date') return String(actual || '').slice(0, 10) === raw;
    if (definition?.type === 'number') return actual !== null && actual !== undefined && actual !== '' && Number(actual) === Number(raw);
    return normalized(actual).includes(normalized(raw));
  }

  function filteredRows() {
    return state.rows.filter(row => Object.entries(state.filters).every(([key, raw]) => matchesFilter(row, key, raw)));
  }

  function drawRows(root) {
    const rows = filteredRows();
    const count = root.querySelector('[data-delivery-count]');
    const body = root.querySelector('[data-delivery-body]');
    if (!state.hasRun) {
      count.textContent = '';
      body.replaceChildren();
      return;
    }
    count.textContent = `${rows.length} schedule line${rows.length === 1 ? '' : 's'}${state.rows.length !== rows.length ? ` of ${state.rows.length}` : ''}`;
    body.innerHTML = rows.length
      ? rows.map(row => `<tr>${fields.map(([key]) => `<td>${esc(value(row[key]))}</td>`).join('')}</tr>`).join('')
      : `<tr><td class="delivery-schedule-empty" colspan="${fields.length}">${state.rows.length ? 'No schedule lines match these selection parameters.' : 'No delivery schedule lines were returned.'}</td></tr>`;
  }

  function renderFilterFields(root) {
    const container = root.querySelector('[data-delivery-filter-fields]');
    const definitions = filterDefinitions.filter(definition => state.visibleFilters.has(definition.key) && !(supplierToken && definition.key === 'Supplier'));
    container.innerHTML = definitions.map(definition => {
      const key = definition.key;
      const id = `delivery-filter-${key}`;
      const current = esc(state.filters[key] || '');
      const hasSuggestions = definition.type !== 'date';
      const inputType = definition.type === 'date' ? 'date' : 'text';
      const numberAttributes = definition.type === 'number' ? ' inputmode="decimal"' : '';
      const suggestionAttributes = hasSuggestions ? ` autocomplete="off" role="combobox" aria-autocomplete="list" aria-haspopup="grid" aria-expanded="false" aria-controls="delivery-suggestions-${key}"` : '';
      const panel = hasSuggestions ? `<div class="delivery-suggestion-panel" data-delivery-suggestion-panel="${key}" hidden><div id="delivery-suggestions-${key}" data-delivery-suggestion-list role="grid" aria-label="${esc(definition.label)} suggestions"></div><div data-delivery-suggestion-status role="status"></div></div>` : '';
      return `<div class="delivery-filter-field" data-delivery-filter-field="${key}"><label for="${id}">${esc(definition.label)}</label><input id="${id}" class="form-control" name="${key}" type="${inputType}" value="${current}"${numberAttributes}${suggestionAttributes}>${panel}</div>`;
    }).join('') + (supplierToken ? '<p class="delivery-supplier-scope">Supplier results are restricted to your account.</p>' : '');
    for (const definition of definitions) if (definition.type !== 'date') setupSuggestions(root, definition.key);
  }

  function setupSuggestions(root, key) {
    const input = root.querySelector(`[name="${key}"]`);
    const panel = root.querySelector(`[data-delivery-suggestion-panel="${key}"]`);
    if (!input || !panel) return;
    const list = panel.querySelector('[data-delivery-suggestion-list]');
    const status = panel.querySelector('[data-delivery-suggestion-status]');
    const definition = suggestionDefinition(key);
    let timer;
    let active = -1;
    let selectedValue = '';

    function close() {
      clearTimeout(timer);
      active = -1;
      panel.hidden = true;
      list.replaceChildren();
      status.textContent = '';
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }

    function choose(row) {
      input.value = selectedValue = row.dataset.deliverySuggestionValue;
      close();
    }

    async function suggest(query) {
      if (!input.isConnected) return;
      panel.hidden = false;
      status.textContent = 'Searching SAP…';
      const params = new URLSearchParams({ suggest: key, query, limit: '10' });
      if (supplierToken) params.set('token', supplierToken);
      try {
        const response = await fetch(`/api/delivery-schedule?${params}`, { headers: { Accept: 'application/json', ...(supplierToken ? { 'X-Supplier-Access-Token': supplierToken } : {}) } });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || `SAP returned HTTP ${response.status}.`);
        const data = payload?.d || payload;
        const unique = [...new Map((Array.isArray(data?.value) ? data.value : []).map(row => [String(definition.value(row)), row])).values()].slice(0, 10);
      status.textContent = unique.length ? '' : 'No matching suggestions found.';
      if (!unique.length) return;
      list.innerHTML = `<table class="delivery-suggestion-table" role="presentation"><thead><tr role="row">${definition.columns.map(([, label]) => `<th role="columnheader">${esc(label)}</th>`).join('')}</tr></thead><tbody>${unique.map((row, index) => `<tr id="delivery-suggestion-${key}-${index}" role="option" aria-selected="false" data-delivery-suggestion-value="${esc(definition.value(row))}">${definition.columns.map(([field]) => `<td>${esc(value(row[field]))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      input.setAttribute('aria-expanded', 'true');
      } catch (error) {
        status.textContent = `Could not load suggestions: ${error.message}`;
      }
    }

    function schedule() {
      close();
      const query = input.value.trim();
      if (query && query !== selectedValue) timer = setTimeout(() => suggest(query), 250);
    }

    input.addEventListener('input', () => { selectedValue = ''; schedule(); });
    input.addEventListener('focus', schedule);
    input.addEventListener('blur', () => setTimeout(close, 120));
    list.addEventListener('mousedown', event => event.preventDefault());
    list.addEventListener('click', event => {
      const row = event.target.closest('[data-delivery-suggestion-value]');
      if (row) choose(row);
    });
    input.addEventListener('keydown', event => {
      const rows = list.querySelectorAll('[data-delivery-suggestion-value]');
      if (event.key === 'Escape') close();
      else if (rows.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        rows[active]?.setAttribute('aria-selected', 'false');
        const last = rows.length - 1;
        active = event.key === 'ArrowDown' ? (active >= last ? 0 : active + 1) : (active <= 0 ? last : active - 1);
        rows[active].setAttribute('aria-selected', 'true');
        input.setAttribute('aria-activedescendant', rows[active].id);
        rows[active].scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } else if (event.key === 'Enter' && rows[active]) {
        event.preventDefault();
        choose(rows[active]);
      }
    });
  }

  async function load(root) {
    if (state.loading) return;
    state.loading = true;
    const message = root.querySelector('[data-delivery-message]');
    message.textContent = 'Running Delivery Schedule selection…';
    root.querySelector('[data-delivery-refresh]').disabled = true;
    try {
      const params = new URLSearchParams();
      const queryNames = { DocumentNumber: 'po', Supplier: 'supplier', Material: 'material', DeliveryDate: 'date' };
      for (const [key, raw] of Object.entries(state.filters)) {
        if (filterDefinition(key)?.type === 'number') continue;
        const queryName = queryNames[key] || `field_${key}`;
        if (raw) params.set(queryName, raw);
      }
      let path = `/api/delivery-schedule?${params}`;
      const visited = new Set();
      const rows = [];
      while (path) {
        if (visited.has(path)) throw new Error('SAP repeated a Delivery Schedule page. Please retry.');
        visited.add(path);
        const response = await fetch(path, { headers: { Accept: 'application/json', ...(supplierToken ? { 'X-Supplier-Access-Token': supplierToken } : {}) } });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || `SAP returned HTTP ${response.status}.`);
        const data = payload?.d || payload;
        rows.push(...(Array.isArray(data?.value) ? data.value : Array.isArray(data?.results) ? data.results : Array.isArray(data) ? data : []));
        path = data?.['@odata.nextLink'] || '';
        if (path && !path.startsWith('/api/delivery-schedule?')) throw new Error('SAP returned an invalid Delivery Schedule page link.');
      }
      state.rows = rows;
      state.hasRun = true;
      message.textContent = `Delivery schedule loaded from SAP. ${state.rows.length} line${state.rows.length === 1 ? '' : 's'} available.`;
      drawRows(root);
      root.querySelectorAll('[data-delivery-filter-field] input[role="combobox"]').forEach(input => input._deliveryRefreshSuggestions?.());
    } catch (error) {
      state.rows = [];
      state.hasRun = true;
      message.textContent = `Could not load Delivery Schedule: ${error.message}`;
      drawRows(root);
      root.querySelectorAll('[data-delivery-filter-field] input[role="combobox"]').forEach(input => input._deliveryRefreshSuggestions?.());
    } finally {
      state.loading = false;
      root.querySelector('[data-delivery-refresh]').disabled = false;
    }
  }

  function render(content, back) {
    Portal.setPageBack(back, 'Return to Deliveries / ASN');
    Portal.setRoute('delivery', 'Delivery Schedule');
    Portal.$('#page-title').textContent = 'Delivery Schedule';
    Portal.$('#page-subtitle').textContent = 'Purchase order items and planned delivery schedule lines';
    Portal.$('#view-label').textContent = supplierToken ? 'SUPPLIER VIEW' : 'COMPANY VIEW';
    content.innerHTML = `<section class="delivery-schedule card" aria-label="Delivery Schedule">
      <form class="delivery-schedule-filters" data-delivery-filter-form>
        <div class="delivery-schedule-filter-fields" data-delivery-filter-fields></div>
        <div class="delivery-schedule-actions"><button class="button-primary" type="submit">Go</button><button class="button-secondary" type="button" data-delivery-refresh>Refresh</button><button class="button-secondary" type="button" data-delivery-clear>Clear</button><button class="button-secondary delivery-filter-settings" type="button" data-delivery-settings aria-label="Adapt Filters" title="Adapt Filters" aria-haspopup="dialog"><span aria-hidden="true">⚙</span></button></div>
      </form>
      <dialog class="delivery-adapt-dialog" data-delivery-adapt-dialog aria-labelledby="delivery-adapt-title">
        <form method="dialog"><h2 id="delivery-adapt-title">Adapt Filters</h2><div class="delivery-filter-options">${filterDefinitions.filter(definition => !(supplierToken && definition.key === 'Supplier')).map(definition => `<label><input type="checkbox" value="${definition.key}"> ${esc(definition.label)}</label>`).join('')}</div><div class="delivery-adapt-actions"><button class="button-secondary" value="cancel" autofocus>Cancel</button><button class="button-primary" value="apply">Apply</button></div></form>
      </dialog>
      <div class="delivery-schedule-status"><p data-delivery-message role="status" aria-live="polite"></p><span data-delivery-count></span></div>
      <div class="delivery-schedule-table-wrap" role="region" aria-label="Delivery schedule lines" tabindex="0">
        <table class="table delivery-schedule-table"><thead><tr>${fields.map(([, label]) => `<th scope="col">${esc(label)}</th>`).join('')}</tr></thead><tbody data-delivery-body></tbody></table>
      </div>
    </section>`;
    const root = content.querySelector('.delivery-schedule');
    renderFilterFields(root);
    const form = root.querySelector('[data-delivery-filter-form]');
    const dialog = root.querySelector('[data-delivery-adapt-dialog]');
    const options = [...dialog.querySelectorAll('input[type="checkbox"]')];
    root.querySelector('[data-delivery-settings]').onclick = () => {
      const currentFilters = {};
      for (const definition of filterDefinitions) {
        const input = form.elements[definition.key];
        if (input && input.value.trim()) currentFilters[definition.key] = input.value.trim();
      }
      state.filters = currentFilters;
      options.forEach(option => { option.checked = state.visibleFilters.has(option.value); });
      dialog.returnValue = '';
      dialog.showModal();
    };
    dialog.addEventListener('close', () => {
      if (dialog.returnValue !== 'apply' || !root.isConnected) return;
      state.visibleFilters = new Set(options.filter(option => option.checked).map(option => option.value));
      if (supplierToken) state.visibleFilters.delete('Supplier');
      for (const key of Object.keys(state.filters)) if (!state.visibleFilters.has(key)) delete state.filters[key];
      renderFilterFields(root);
    });
    form.onsubmit = event => {
      event.preventDefault();
      state.filters = {};
      for (const definition of filterDefinitions) {
        const input = form.elements[definition.key];
        if (input && input.value.trim()) state.filters[definition.key] = input.value.trim();
      }
      load(root);
    };
    root.querySelector('[data-delivery-clear]').onclick = () => {
      state.filters = {};
      state.rows = [];
      state.hasRun = false;
      renderFilterFields(root);
      root.querySelector('[data-delivery-message]').textContent = '';
      root.querySelector('[data-delivery-count]').textContent = '';
      root.querySelector('[data-delivery-body]').replaceChildren();
    };
    root.querySelector('[data-delivery-refresh]').onclick = () => load(root);
    load(root);
  }

  window.DeliverySchedule = { render };
})();
