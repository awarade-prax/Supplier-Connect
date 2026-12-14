(() => {
  const esc=Portal.escapeHtml;
  const rows=value=>{const data=value?.d||value;return Array.isArray(data?.results)?data.results:Array.isArray(data)?data:(data?[data]:[])};
  const quote=value=>String(value||'').replace(/'/g,"''");
  const date=value=>{const match=String(value||'').match(/^\/Date\((\d+)/);const parsed=match?new Date(Number(match[1])):new Date(value);return Number.isNaN(parsed.getTime())?'':parsed.toISOString().slice(0,10)};
  const charges = {
    PFCharges: 'P&F Charges',
    InstallationSoftwareCharges: 'Installation Software Charges',
    Freight: 'Freight',
    Insurance: 'Insurance'
  };
  function chargeFields(header = {}) {
    return Object.entries(charges).map(([name, label]) =>
      `<label>${esc(label)}<input class="form-control" type="number" min="0" max="999999999999.999" step="0.001" name="${name}" value="${esc(header[name] ?? '')}"></label>`
    ).join('');
  }
  function showUploadDialog(initialMessage = 'Validating and applying the Excel file…') {
    const root = Portal.$('#dialog-root');
    root.innerHTML = `<div class="modal fade quotation-upload-modal" tabindex="-1" aria-labelledby="quotation-upload-title" aria-hidden="true"><div class="modal-dialog modal-dialog-centered"><div class="modal-content"><div class="modal-body"><span data-upload-spinner class="spinner-border text-primary" role="status" aria-hidden="true"></span><div><strong data-upload-title id="quotation-upload-title">Uploading quotation items</strong><p data-upload-message>${esc(initialMessage)}</p></div></div><div class="modal-footer"><button type="button" class="button-primary" data-upload-close hidden>Close</button></div></div></div></div>`;
    const element = root.firstElementChild;
    const modal = window.bootstrap?.Modal ? window.bootstrap.Modal.getOrCreateInstance(element, { backdrop: 'static', keyboard: false }) : null;
    let shown = Promise.resolve();
    if (modal) {
      shown = new Promise(resolve => element.addEventListener('shown.bs.modal', resolve, { once: true }));
      modal.show();
    } else {
      element.style.display = 'block'; element.classList.add('show');
      const backdrop = document.createElement('div'); backdrop.className = 'modal-backdrop fade show'; document.body.append(backdrop); document.body.classList.add('modal-open');
    }
    const close = async () => {
      await shown;
      if (modal) await new Promise(resolve => {
        element.addEventListener('hidden.bs.modal', () => { modal.dispose(); resolve(); }, { once: true });
        modal.hide();
      });
      else { element.classList.remove('show'); element.style.display = 'none'; document.querySelector('.modal-backdrop')?.remove(); document.body.classList.remove('modal-open'); }
      if (root.firstElementChild === element) root.replaceChildren();
    };
    element.querySelector('[data-upload-close]').addEventListener('click', close);
    return {
      finish(message, isError = false) {
        element.querySelector('[data-upload-spinner]').hidden = true;
        element.querySelector('[data-upload-title]').textContent = isError ? 'Upload failed' : 'Upload complete';
        element.querySelector('[data-upload-message]').textContent = message;
        element.querySelector('[data-upload-close]').hidden = false;
      }
    };
  }
  function attachmentSection(id = 'quotation-attachments') {
    return `<section id="${id}" class="quotation-attachments quotation-content-section" data-quotation-attachments><div class="quotation-attachments-heading"><div><h2>Attachments</h2><p>Files are shown here for this session only.</p></div><div><input type="file" data-display-only-attachment multiple hidden><button type="button" class="button-secondary quotation-attachment-add" data-attachment-add><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M8 2v12M2 8h12"/></svg><span>Add Attachments</span></button></div></div><ul class="quotation-attachment-list" data-attachment-list><li class="quotation-attachment-empty">No attachments added.</li></ul></section>`;
  }
  function bindAttachmentSection(container) {
    const section = container.querySelector('[data-quotation-attachments]');
    if (!section) return;
    const picker = section.querySelector('[data-display-only-attachment]');
    const list = section.querySelector('[data-attachment-list]');
    const files = [];
    const sizeText = bytes => {
      if (bytes < 1024) return `${bytes} B`;
      const units = ['KB', 'MB', 'GB', 'TB'];
      let size = bytes / 1024, unit = 0;
      while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit++; }
      return `${size < 10 ? size.toFixed(1) : Math.round(size)} ${units[unit]}`;
    };
    const render = () => {
      list.innerHTML = files.length ? files.map((file, index) => `<li><span class="quotation-attachment-file"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M4 1.5h5l3 3v10H4zM9 1.5v3h3M6 8h4M6 10.5h4"/></svg><span class="quotation-attachment-name" title="${esc(file.name)}">${esc(file.name)}</span><span class="quotation-attachment-size">${sizeText(file.size)}</span></span><button type="button" class="quotation-attachment-remove" data-attachment-remove="${index}" aria-label="Remove ${esc(file.name)}">Remove</button></li>`).join('') : '<li class="quotation-attachment-empty">No attachments added.</li>';
    };
    section.querySelector('[data-attachment-add]').addEventListener('click', () => picker.click());
    picker.addEventListener('change', () => {
      files.push(...Array.from(picker.files || []));
      picker.value = '';
      render();
    });
    list.addEventListener('click', event => {
      const button = event.target.closest('[data-attachment-remove]');
      if (!button) return;
      files.splice(Number(button.dataset.attachmentRemove), 1);
      render();
    });
  }
  function quotationSectionTabs() {
    return '<nav class="quotation-section-tabs" data-quotation-tabs aria-label="Quotation sections"><button type="button" class="is-active" data-section-target="quotation-general" aria-current="location">General Information</button><button type="button" data-section-target="quotation-items">Quotation Items</button><button type="button" data-section-target="quotation-attachments">Attachments</button></nav>';
  }
  function bindQuotationSections(container) {
    container._quotationSectionsObserver?.disconnect();
    const nav = container.querySelector('[data-quotation-tabs]');
    if (!nav) return;
    const buttons = [...nav.querySelectorAll('[data-section-target]')];
    const activate = id => buttons.forEach(button => {
      const active = button.dataset.sectionTarget === id;
      button.classList.toggle('is-active', active);
      if (active) button.setAttribute('aria-current', 'location'); else button.removeAttribute('aria-current');
    });
    buttons.forEach(button => button.addEventListener('click', () => {
      const section = container.querySelector(`#${button.dataset.sectionTarget}`);
      if (!section) return;
      activate(button.dataset.sectionTarget);
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    const sections = buttons.map(button => container.querySelector(`#${button.dataset.sectionTarget}`)).filter(Boolean);
    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver(entries => {
        const visible = entries.filter(entry => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length) activate(visible[0].target.id);
      }, { root: document.querySelector('.content-area'), rootMargin: '-8% 0px -70% 0px', threshold: 0 });
      container._quotationSectionsObserver = observer;
      sections.forEach(section => observer.observe(section));
    }
  }
  function renderList(content, back = () => {}, { company = false, page = 1, filters = {} } = {}) {
    const pageSize = 50;
    const { filterForm, filterActions, filtersFromForm } = window.RfqInbox;
    const entity = company ? 'Open_RFQ' : 'Bidderwise_Open_RFQ';
    Portal.setRoute('rfq', 'Submit Quotation');
    Portal.$('#page-title').textContent = 'Submit Quotation';
    Portal.$('#page-subtitle').textContent = company ? 'Select an open RFQ to prepare a supplier quotation' : 'Open RFQs assigned to your supplier';
    Portal.$('#view-label').textContent = company ? 'COMPANY RFQ DETAILS' : 'SUPPLIER RFQ DETAILS';
    content.innerHTML = `<div class="rfq-toolbar">
      <button type="button" class="button-secondary" data-q-list-back>Return to RFQs &amp; Quotes</button>
      <button type="button" class="button-secondary" data-q-refresh>Refresh</button>
    </div><section class="card rfq-card rfq-list-card">
      <div class="rfq-list-heading"><h2>Open Requests for Quotation</h2>${filterActions('open-rfq-filters')}</div>
      ${filterForm('open-rfq-filters')}
      <p class="rfq-message" data-q-list-message role="status" aria-live="polite"></p>
      <div class="rfq-table-wrap"><table class="table rfq-table rfq-list-table">
        <thead><tr><th>RFQ</th><th>Type</th><th>Description</th><th>Purchasing Organization</th><th>Purchasing Group</th><th>Company Code</th><th>Currency</th><th>Target Value</th><th>Quotation Deadline</th><th>Created By</th><th>Created On</th><th></th></tr></thead>
        <tbody data-q-list-rows></tbody>
      </table></div>
      <div class="rfq-pagination"><span data-q-count></span><div>
        <button type="button" class="button-secondary" data-q-prev ${page <= 1 ? 'disabled' : ''}>Previous</button>
        <span>Page ${page}</span>
        <button type="button" class="button-secondary" data-q-next disabled>Next</button>
      </div></div>
    </section>`;
    const message = content.querySelector('[data-q-list-message]');
    const body = content.querySelector('[data-q-list-rows]');
    const refresh = content.querySelector('[data-q-refresh]');
    const next = content.querySelector('[data-q-next]');
    const countLabel = content.querySelector('[data-q-count]');
    const form = content.querySelector('[data-rfq-filters]');
    for (const [name, value] of Object.entries(filters)) form.elements.namedItem(name).value = value;
    const params = new URLSearchParams({
      $top: String(pageSize), $skip: String((page - 1) * pageSize), $inlinecount: 'allpages',
      $orderby: 'CreationDate desc,RequestForQuotation asc'
    });
    const conditions = filtersFromForm(form);
    if (conditions.length) params.set('$filter', conditions.join(' and '));
    const query = `?${params}`;
    const showPage = (page, values = filters) => renderList(content, back, { company, page, filters: values });
    form.addEventListener('submit', event => {
      event.preventDefault();
      showPage(1, Object.fromEntries(new FormData(form)));
    });
    form.addEventListener('reset', event => {
      event.preventDefault();
      showPage(1, {});
    });
    const open = number => render(content, { RequestForQuotation: number }, () => showPage(page), '', company);
    content.querySelector('[data-q-list-back]').addEventListener('click', back);
    content.querySelector('[data-q-prev]').addEventListener('click', () => showPage(page - 1));
    next.addEventListener('click', () => showPage(page + 1));
    refresh.addEventListener('click', load);

    async function load() {
      message.textContent = 'Loading open RFQs…';
      refresh.disabled = next.disabled = true;
      try {
        const response = await Portal.rfqOdata(entity, { query });
        if (!body.isConnected) return;
        const data = response?.d || response;
        const entries = rows(response);
        const items = [...new Map(entries.map(row => [row.RequestForQuotation, row])).values()].filter(row => row.RequestForQuotation);
        body.innerHTML = items.length ? items.map(row => `<tr data-q-list-row="${esc(row.RequestForQuotation)}">
          <td><strong>${esc(row.RequestForQuotation)}</strong></td>
          <td>${esc(row.RFQType || '—')}</td><td>${esc(row.RFQDescription || '—')}</td>
          <td>${esc(row.PurchasingOrganization || '—')}</td><td>${esc(row.PurchasingGroup || '—')}</td>
          <td>${esc(row.CompanyCode || '—')}</td><td>${esc(row.DocumentCurrency || '—')}</td>
          <td>${esc(row.TargetValue || '—')}</td><td>${esc(date(row.QuotationDeadline) || '—')}</td>
          <td>${esc(row.UserFullName || row.USerFullName || row.CreatedBy || '—')}</td>
          <td>${esc(date(row.CreationDate) || '—')}</td>
          <td><button type="button" class="rfq-open" aria-label="Submit quotation for RFQ ${esc(row.RequestForQuotation)}">›</button></td>
        </tr>`).join('') : '<tr><td colspan="12" class="rfq-empty">No open RFQs found.</td></tr>';
        message.textContent = items.length ? '' : 'No open RFQs found.';
        const total = data?.__count;
        countLabel.textContent = total == null ? `${items.length} on this page` : `${total} open RFQ${Number(total) === 1 ? '' : 's'}`;
        next.disabled = total == null ? !data?.__next && entries.length < pageSize : page * pageSize >= Number(total);
        body.querySelectorAll('[data-q-list-row]').forEach(row => {
          const select = () => open(row.dataset.qListRow);
          row.addEventListener('click', event => { if (!event.target.closest('button,a,input,select')) select(); });
          row.querySelector('button').addEventListener('click', select);
        });
      } catch (error) {
        if (message.isConnected) message.textContent = `Could not load open RFQs: ${error.message}`;
      } finally {
        refresh.disabled = false;
      }
    }
    load();
  }
  function showResultModal(number,result){const root=Portal.$('#dialog-root');const trigger=document.activeElement;const items=result.itemResults||[];root.innerHTML=`<div class="modal fade quotation-result-modal" tabindex="-1" aria-labelledby="quotation-result-title" aria-hidden="true"><div class="modal-dialog modal-dialog-centered"><div class="modal-content"><div class="modal-header"><h2 class="modal-title fs-5" id="quotation-result-title">Quotation saved</h2><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div><div class="modal-body"><div class="quotation-result-number"><span>Quotation No.</span><strong>${esc(number||'—')}</strong></div><h3>Item patch status</h3><div class="rfq-table-wrap"><table class="table rfq-table quotation-result-items"><thead><tr><th>Item</th><th>Patch Status</th><th>Net Price</th></tr></thead><tbody>${items.length?items.map(item=>`<tr><td>${esc(item.item||'—')}</td><td><span class="quotation-patch-success">Patched and verified</span></td><td>${esc(item.price||'—')} ${esc(item.currency||'')}</td></tr>`).join(''):'<tr><td colspan="3" class="rfq-empty">No item price was provided.</td></tr>'}</tbody></table></div></div><div class="modal-footer"><button type="button" class="button-primary" data-result-close>Close</button></div></div></div></div>`;const element=root.firstElementChild;if(!window.bootstrap?.Modal){element.removeAttribute('aria-hidden');element.style.display='block';element.classList.add('show');const backdrop=document.createElement('div');backdrop.className='modal-backdrop fade show';document.body.append(backdrop);document.body.classList.add('modal-open');const close=()=>{element.classList.remove('show');element.style.display='none';backdrop.remove();document.body.classList.remove('modal-open');root.replaceChildren();if(trigger?.isConnected)trigger.focus()};element.querySelectorAll('[data-bs-dismiss="modal"],[data-result-close]').forEach(button=>button.addEventListener('click',close));element.addEventListener('click',event=>{if(event.target===element)close()});element.addEventListener('keydown',event=>{if(event.key==='Escape')close()});return}const modal=window.bootstrap.Modal.getOrCreateInstance(element);element.querySelector('[data-result-close]').addEventListener('click',()=>modal.hide());element.addEventListener('hidden.bs.modal',()=>{root.replaceChildren();if(trigger?.isConnected)trigger.focus()},{once:true});modal.show()}
  async function render(content,initial={},back=()=>{},revisionNumber='',company=false){
    const initialNo=String(initial.RequestForQuotation||'');
    const title = revisionNumber ? 'Revise Quotation' : 'Submit Quotation';
    Portal.setRoute('rfq', title, revisionNumber ? `draft/${revisionNumber}` : initialNo);
    Portal.$('#page-title').textContent = title;
    Portal.$('#page-subtitle').textContent = revisionNumber ? `Supplier quotation ${revisionNumber}` : 'Prepare your supplier quotation';
    Portal.$('#view-label').textContent = company ? 'COMPANY RFQ DETAILS' : 'SUPPLIER RFQ DETAILS';
    content.innerHTML=`<div class="rfq-toolbar${revisionNumber ? ' quotation-revision-toolbar' : ''}"><button type="button" class="button-secondary" data-q-back>‹ &nbsp;Return</button>${revisionNumber ? '<span class="quotation-version">Current Version <strong data-q-version></strong></span>' : ''}</div><p class="rfq-message" data-q-message role="status" aria-live="polite"></p>${quotationSectionTabs()}<form class="card rfq-card rfq-quote-form" data-q-form data-warn-unsaved hidden><section id="quotation-general" class="quotation-content-section"><h2>General Information</h2><div class="rfq-quote-grid"><label>RFQ Number<input class="form-control" name="RFQNumber" value="${esc(initialNo)}" readonly></label><label>RFQ Status<input class="form-control" name="RFQStatus" readonly></label><label>Supplier${company && !revisionNumber ? '<select class="form-control" name="Supplier" required disabled><option value="">Loading suppliers?</option></select>' : '<input class="form-control" name="SupplierName" readonly>'}</label><input type="hidden" name="SupplierNumber"><label>RFQ Due Date<input class="form-control" name="RFQdueDate" type="date" readonly></label><label>Quotation Submission Date<input class="form-control" name="QuotationSubmissionDate" type="date" required></label><label>Currency<input class="form-control" name="Currency" maxlength="5" readonly></label><label>Payment Terms<input class="form-control" name="PaymentTerms" maxlength="4"></label><label>Supply From Location<input class="form-control" name="SupplyLocation" maxlength="28"></label><label>Quotation Valid Till<input class="form-control" name="QuotationValidTill" type="date"></label><label>Freight / Incoterms<input class="form-control" name="FreightIncoterms" maxlength="3"></label>${chargeFields()}<label class="wide">Header Remarks<textarea class="form-control" name="HeaderRemarks" maxlength="500" rows="2"></textarea></label></div></section><section id="quotation-items" class="quotation-content-section"><div class="rfq-quote-items-heading"><h2>Quotation Items</h2><div class="rfq-quote-file-actions"><button type="button" class="button-primary rfq-quote-file-button" data-q-download title="Download item details and quotation fields as Excel"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M8 1.5v8m-3-3 3 3 3-3M2 10.5v3h12v-3"/></svg><span>Download Excel</span></button><button type="button" class="button-primary rfq-quote-file-button" data-q-upload-trigger title="Upload a completed quotation Excel file"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M8 14.5v-8m-3 3 3-3 3 3M2 5.5v-3h12v3"/></svg><span>Upload Excel</span></button><input type="file" data-q-upload accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden></div></div><div class="rfq-table-wrap"><table class="table rfq-table rfq-quote-items"><thead><tr><th>Item</th><th>Description</th><th>Requested Qty</th><th>Quoted Qty</th><th>Price</th><th>Expected Delivery</th><th>Special Conditions</th></tr></thead><tbody data-q-items><tr><td colspan="7" class="rfq-empty">Select an RFQ.</td></tr></tbody></table></div><p class="rfq-message" data-q-status role="status" aria-live="polite"></p></section>${attachmentSection()}<div class="rfq-quote-actions"><button type="button" class="button-secondary" data-q-draft>Save Draft</button><button type="submit" class="button-primary">Submit Quotation</button></div></form>`;
    const form = content.querySelector('[data-q-form]');
    bindAttachmentSection(form);
    bindQuotationSections(content);
    const supplierSelect = form.elements.namedItem('Supplier');
    const message = content.querySelector('[data-q-message]');
    const status = content.querySelector('[data-q-status]');
    const fields = [...form.querySelectorAll('.rfq-quote-grid input, .rfq-quote-grid textarea')];
    const actions = form.querySelector('.rfq-quote-actions');
    const token = new URLSearchParams(location.search).get('token') || '';
    const tracking = window.QuotationTracking;
    let itemSource = [];
    let editable = false;
    let saving = false;

    content.querySelector('[data-q-back]').addEventListener('click', back);

    function setEditable(value) {
      editable = value;
      for (const field of fields) field.disabled = !value;
      for (const field of form.querySelectorAll('[data-q-row] input')) field.disabled = !value;
      actions.hidden = !value;
      for (const button of actions.querySelectorAll('button')) button.disabled = !value || saving || Boolean(supplierSelect?.disabled);
    }

    function renderItems(items, savedItems = []) {
      itemSource = items;
      const itemKey = value => String(value || '').replace(/^0+/, '');
      form.querySelector('[data-q-items]').innerHTML = items.length ? items.map((item, i) => {
        const saved = savedItems.find(row => itemKey(row.RequestForQuotationItem || row.SupplierQuotationItem) === itemKey(item.RequestForQuotationItem));
        return `<tr data-q-row="${i}"><td>${esc(item.RequestForQuotationItem || '')}</td><td>${esc(item.ShortText || item.Material || '')}</td><td>${esc(item.RequestedQuantity || '')}</td><td><input class="form-control" type="number" min="0" step="0.001" name="qty" value="${esc(saved?.ScheduleLineOrderQuantity ?? item.RequestedQuantity ?? '')}" aria-label="Quoted quantity"></td><td><input class="form-control" type="number" min="0" step="0.01" name="price" value="${esc(String(saved?.NetPriceAmount ?? '').replace(/(\.\d{2})0+$/, '$1'))}" aria-label="Price"></td><td><input class="form-control" type="date" name="delivery" value="${esc(date(saved && Object.hasOwn(saved, 'CboDeliveryDate') ? saved.CboDeliveryDate : saved?.ScheduleLineDeliveryDate || item.DeliveryDate))}" aria-label="Expected delivery"></td><td><input class="form-control" maxlength="500" name="conditions" value="${esc(saved?.ItemRemarks || '')}" aria-label="Special conditions"></td></tr>`;
      }).join('') : '<tr><td colspan="7" class="rfq-empty">No quotation items found.</td></tr>';
    }

    const itemColumns = [
      ['RFQ Number', () => form.elements.RFQNumber.value],
      ['Supplier Number', () => form.elements.namedItem('SupplierNumber')?.value || form.elements.namedItem('Supplier')?.value || ''],
      ['RFQ Item', item => item.RequestForQuotationItem || ''],
      ['Material', item => item.Material || ''],
      ['Description', item => item.ShortText || item.PurchasingDocumentItemText || ''],
      ['Requested Quantity', item => item.RequestedQuantity || ''],
      ['Unit of Measure', item => item.OrderQuantityUnit || item.BaseUnit || item.PurchaseOrderQuantityUnit || ''],
      ['Quoted Quantity (editable)', (_, row) => row?.querySelector('[name=qty]')?.value || ''],
      ['Price (editable)', (_, row) => row?.querySelector('[name=price]')?.value || ''],
      ['Expected Delivery (editable)', (_, row) => row?.querySelector('[name=delivery]')?.value || ''],
      ['Special Conditions (editable)', (_, row) => row?.querySelector('[name=conditions]')?.value || '']
    ];

    function downloadItems() {
      if (!window.ExcelJS) { status.textContent = 'Excel support is unavailable.'; return; }
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Quotation Items');
      sheet.addRow(itemColumns.map(([name]) => name));
      const formRows = [...form.querySelectorAll('[data-q-row]')];
      itemSource.forEach((item, index) => sheet.addRow(itemColumns.map(([, value]) => value(item, formRows[index]))));
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      sheet.columns.forEach((column, index) => { column.width = [20,20,16,18,38,20,18,18,16,20,40][index]; });
      sheet.getRow(1).font = { bold: true, color: { argb: 'FF123C61' } };
      sheet.getRow(1).alignment = { vertical: 'middle', wrapText: true };
      sheet.autoFilter = { from: 'A1', to: `K${Math.max(1, itemSource.length + 1)}` };
      workbook.xlsx.writeBuffer().then(buffer => {
        const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
      const supplierNumber = form.elements.namedItem('SupplierNumber')?.value || form.elements.namedItem('Supplier')?.value || '';
      link.download = `${form.elements.RFQNumber.value || 'RFQ'}_${supplierNumber || 'Supplier'}.xlsx`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }).catch(error => { status.textContent = `Could not create Excel file: ${error.message}`; });
    }

    async function uploadItems(file) {
      if (!file) return;
      const currentSupplier = String(form.elements.namedItem('SupplierNumber')?.value || form.elements.namedItem('Supplier')?.value || '').trim();
      if (!currentSupplier) { showUploadDialog('Select a supplier first, then upload the Excel file.').finish('Select a supplier first, then upload the Excel file.', true); return; }
      if (!window.ExcelJS) { showUploadDialog('Excel support is unavailable.').finish('Excel support is unavailable.', true); return; }
      const uploadDialog = showUploadDialog();
      try {
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(await file.arrayBuffer());
        const sheet = workbook.getWorksheet('Quotation Items') || workbook.worksheets[0];
        if (!sheet) throw new Error('The workbook has no worksheet.');
        const headers = new Map();
        sheet.getRow(1).eachCell((cell, column) => headers.set(String(cell.text || cell.value || '').trim().toLowerCase().replace(/\s*\(editable\)$/, ''), column));
        const editableHeaders = ['quoted quantity', 'price', 'expected delivery', 'special conditions'];
        const findHeader = label => headers.get(label);
        const fileRfqColumn = findHeader('rfq number');
        const fileSupplierColumn = findHeader('supplier number');
        if (!fileRfqColumn || !fileSupplierColumn) throw new Error('This file is missing the RFQ Number or Supplier Number identifiers. Download a fresh template and try again.');
        const meta = sheet.getRow(2);
        const fileRfq = String(meta.getCell(fileRfqColumn).value ?? '').trim();
        const fileSupplier = String(meta.getCell(fileSupplierColumn).value ?? '').trim();
        const currentRfq = String(form.elements.RFQNumber.value || '').trim();
        if (!fileRfq || !fileSupplier) throw new Error('The workbook is missing its RFQ Number or Supplier Number. Download a fresh template.');
        if (fileRfq !== currentRfq) throw new Error(`RFQ Number mismatch. This page is for RFQ ${currentRfq}, but the workbook is for ${fileRfq}.`);
        if (fileSupplier !== currentSupplier) throw new Error(`Supplier Number mismatch. This page is for supplier ${currentSupplier}, but the workbook is for ${fileSupplier}.`);
        const itemColumn = findHeader('rfq item');
        const editableColumns = Object.fromEntries(editableHeaders.map(name => [name, findHeader(name)]));
        const missing = ['rfq item', ...editableHeaders].filter(name => name === 'rfq item' ? !itemColumn : !editableColumns[name]);
        if (missing.length) throw new Error(`Missing required columns: ${missing.join(', ')}.`);
        const itemKey = value => String(value ?? '').trim().replace(/^0+/, '') || '0';
        const byItem = new Map(itemSource.map((item, index) => [itemKey(item.RequestForQuotationItem), index]));
        const updates = new Map();
        const issues = [];
        for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber++) {
          const row = sheet.getRow(rowNumber);
          const cell = name => row.getCell(name === 'rfq item' ? itemColumn : editableColumns[name]).value;
          const number = cell('rfq item');
          if (number == null || String(number).trim() === '') continue;
          const index = byItem.get(itemKey(number));
          if (index == null) { issues.push(`Row ${rowNumber}: item ${number} was not found in this RFQ.`); continue; }
          if (updates.has(index)) { issues.push(`Row ${rowNumber}: duplicate item ${number}.`); continue; }
          const quantity = cell('quoted quantity');
          const price = cell('price');
          const deliveryValue = cell('expected delivery');
          const delivery = deliveryValue instanceof Date ? deliveryValue.toISOString().slice(0, 10) : typeof deliveryValue === 'number' ? new Date(Date.UTC(1899, 11, 30) + deliveryValue * 86400000).toISOString().slice(0, 10) : String(deliveryValue ?? '').trim();
          const conditions = cell('special conditions');
          const validDate = !delivery || /^\d{4}-\d{2}-\d{2}$/.test(delivery) || /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(delivery);
          if (quantity !== null && quantity !== '' && (!Number.isFinite(Number(quantity)) || Number(quantity) < 0)) issues.push(`Row ${rowNumber}: quoted quantity must be zero or greater.`);
          else if (price !== null && price !== '' && (!Number.isFinite(Number(price)) || Number(price) < 0)) issues.push(`Row ${rowNumber}: price must be zero or greater.`);
          else if (!validDate) issues.push(`Row ${rowNumber}: expected delivery must be an Excel date or YYYY-MM-DD.`);
          else if (conditions != null && String(conditions).length > 500) issues.push(`Row ${rowNumber}: special conditions exceed 500 characters.`);
          else updates.set(index, {
            quantity: quantity == null ? '' : String(quantity),
            price: price == null ? '' : String(price),
            delivery: /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(delivery) ? (() => { const [month, day, year] = delivery.split('/'); return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`; })() : delivery,
            conditions: conditions == null ? '' : String(conditions)
          });
        }
        for (const [index, values] of updates) {
          const row = form.querySelector(`[data-q-row="${index}"]`);
          row.querySelector('[name=qty]').value = values.quantity;
          row.querySelector('[name=price]').value = values.price;
          row.querySelector('[name=delivery]').value = values.delivery;
          row.querySelector('[name=conditions]').value = values.conditions;
          row.querySelectorAll('input').forEach(input => input.dispatchEvent(new Event('input', { bubbles: true })));
        }
        uploadDialog.finish(`Imported ${updates.size} item${updates.size === 1 ? '' : 's'}.${issues.length ? ` ${issues.join(' ')}` : ''}${issues.length ? ' Review the listed rows before saving.' : ''}`);
      } catch (error) {
        uploadDialog.finish(`Could not import Excel file: ${error.message}`, true);
      }
    }

    function showUploadNotice(message) {
      showUploadDialog(message).finish(message, true);
    }

    content.querySelector('[data-q-download]').addEventListener('click', () => {
      if (!String(form.elements.namedItem('SupplierNumber')?.value || form.elements.namedItem('Supplier')?.value || '').trim()) {
        showUploadNotice('Select a supplier first, then download the Excel file.');
        return;
      }
      downloadItems();
    });
    const upload = content.querySelector('[data-q-upload]');
    content.querySelector('[data-q-upload-trigger]').addEventListener('click', () => {
      if (!String(form.elements.namedItem('SupplierNumber')?.value || form.elements.namedItem('Supplier')?.value || '').trim()) {
        showUploadNotice('Select a supplier first, then upload the Excel file.');
        return;
      }
      upload.click();
    });
    upload.addEventListener('change', async () => { await uploadItems(upload.files[0]); upload.value = ''; });

    function showSaved({ header, items }) {
      content.querySelector('[data-q-version]').textContent = header.VersionNo ?? '—';
      form.elements.SupplierName.value = header.Supplier;
      form.elements.namedItem('SupplierNumber').value = header.Supplier;
      form.elements.RFQdueDate.value = date(header.QuotationLatestSubmissionDate);
      form.elements.QuotationSubmissionDate.value = date(header.QuotationSubmissionDate);
      form.elements.QuotationSubmissionDate.readOnly = true;
      form.elements.Currency.value = header.DocumentCurrency || '';
      for (const name of Object.keys(charges)) form.elements.namedItem(name).value = header[name] ?? '';
      form.elements.HeaderRemarks.value = header.HeaderRemarks || '';
      form.elements.PaymentTerms.value = header.PaymentTerms || '';
      form.elements.SupplyLocation.value = header.IncotermsTransferLocation || '';
      form.elements.QuotationValidTill.value = date(header.BindingPeriodValidityEndDate);
      form.elements.FreightIncoterms.value = header.IncotermsClassification || '';
      renderItems(items.map(item => ({
        RequestForQuotationItem: item.RequestForQuotationItem || item.SupplierQuotationItem,
        ShortText: item.PurchasingDocumentItemText || item.Material
      })), items);
      form.hidden = false;
    }

    async function load(number) {
      form.elements.QuotationSubmissionDate.readOnly = false;
      form.elements.QuotationSubmissionDate.removeAttribute('max');
      renderItems([]);
      setEditable(false);
      status.textContent = '';
      message.textContent = number ? 'Loading RFQ details…' : 'Select an RFQ to prepare your quotation.';
      if (!number) return;
      try {
        const filter = encodeURIComponent(`RequestForQuotation eq '${quote(number)}'`);
        const [headers, items, supplier] = await Promise.all([
          Portal.rfqOdata('RFQ_Header', { query: `?$filter=${filter}&$top=1` }),
          Portal.rfqOdata('RFQ_Item', { query: `?$filter=${filter}&$top=500` }),
          company ? Promise.resolve(null) : Portal.rfqOdata('Bidderwise_Open_RFQ', { query: `?$filter=${filter}&$select=RequestForQuotation,Supplier,SupplierName&$top=1` })
        ]);
        if (!form.isConnected) return;
        const header = rows(headers)[0];
        if (!header) throw new Error('The RFQ could not be found.');
        if (!company) {
          const bidder = rows(supplier).find(row => row.RequestForQuotation === number && row.Supplier);
          if (!bidder) throw new Error('This RFQ is no longer open for quotation by your supplier.');
          form.elements.namedItem('SupplierNumber').value = bidder.Supplier;
          form.elements.SupplierName.value = bidder.SupplierName ? `${bidder.SupplierName} (${bidder.Supplier})` : bidder.Supplier;
        }
        form.elements.RFQStatus.value = header.RFQStatus || '';
        const deadline = date(header.QuotationDeadline);
        form.elements.RFQdueDate.value = deadline;
        if (deadline) {
          const latest = new Date(`${deadline}T00:00:00Z`);
          latest.setUTCDate(latest.getUTCDate() - 1);
          form.elements.QuotationSubmissionDate.max = latest.toISOString().slice(0, 10);
        }
        const today = new Date().toISOString().slice(0, 10);
        form.elements.QuotationSubmissionDate.value = [today, form.elements.QuotationSubmissionDate.max || today].sort()[0];
        form.elements.Currency.value = header.DocumentCurrency || '';
        renderItems(rows(items));
        setEditable(true);
        message.textContent = '';
      } catch (error) {
        if (form.isConnected) message.textContent = `Could not load quotation: ${error.message}`;
      }
    }

    function reviseLink(number) {
      const link = document.createElement('a');
      link.href = `#/rfq/revise-quotation/${encodeURIComponent(`draft/${number}`)}`;
      link.textContent = 'Revise Quotation';
      return link;
    }

    async function save(code, event) {
      event?.preventDefault();
      if (!editable || saving || supplierSelect?.disabled || !form.reportValidity()) return;
      const payload = Object.fromEntries(new FormData(form));
      delete payload.SupplierName;
      delete payload.SupplierNumber;
      payload.Status = code;
      if (revisionNumber) payload.SupplierQuotation = revisionNumber;
      payload.Items = [...form.querySelectorAll('[data-q-row]')].map((row, i) => ({
        RFQItem: itemSource[i].RequestForQuotationItem,
        QuotedQuantity: row.querySelector('[name=qty]').value,
        Price: row.querySelector('[name=price]').value,
        DeliveryDate: row.querySelector('[name=delivery]').value,
        SpecialConditions: row.querySelector('[name=conditions]').value
      }));
      saving = true;
      if (supplierSelect) supplierSelect.disabled = true;
      setEditable(true);
      status.textContent = 'Saving quotation in SAP…';
      const endpoint = company ? '/api/company/rfq/quotation' : revisionNumber ? '/api/rfq/quotation' : '/api/rfq/quotation/from-rfq';
      try {
        const response = await fetch(endpoint, {
          method: revisionNumber ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(company ? {} : { 'X-Supplier-Access-Token': token }) },
          body: JSON.stringify(payload)
        });
        const result = await response.json().catch(() => ({}));
        if (!form.isConnected) return;
        if (!response.ok) {
          if (revisionNumber && response.status === 409) setEditable(false);
          throw new Error(result.error || `Save failed (${response.status})`);
        }
        Portal.markFormClean(form);
        showResultModal(result.supplierQuotation, result);
        setEditable(Boolean(revisionNumber) && result.status === '01');
        status.textContent = `Quotation ${result.supplierQuotation} ${result.status === '01' ? 'saved In Preparation' : tracking.statusText(result.status)}.`;
        if (!revisionNumber && result.status === '01') status.append(' ', reviseLink(result.supplierQuotation));
        if (result.warnings?.length) status.append(' ', result.warnings.join(' '));
        if (revisionNumber) {
          content.querySelector('[data-q-version]').textContent = result.cbo?.versionNo ?? '—';
          if (result.status === '01') {
            try {
              const saved = await tracking.fetchData(revisionNumber, { mode: 'draft' });
              if (form.isConnected) {
                showSaved(saved);
                Portal.markFormClean(form);
              }
            } catch (error) {
              if (form.isConnected) status.append(` Could not reload the saved draft: ${error.message}`);
            }
          }
        }
      } catch (error) {
        status.textContent = `Could not save quotation: ${error.message}`;
        await Portal.showActionResult('Quotation save failed', error.message);
      } finally {
        saving = false;
        if (supplierSelect) supplierSelect.disabled = false;
        setEditable(editable);
      }
    }

    form.querySelector('[data-q-draft]').addEventListener('click', () => save('01'));
    form.addEventListener('submit', event => save('02', event));
    setEditable(false);
    try {
      if (revisionNumber) {
        const saved = await tracking.fetchData(revisionNumber, { mode: 'draft' });
        if (!form.isConnected) return;
        form.elements.RFQNumber.value = saved.header.RequestForQuotation;
        showSaved(saved);
        setEditable(true);
        message.textContent = 'In Preparation';
        return;
      }
      form.hidden = false;
      const details = load(initialNo);
      if (!supplierSelect) return await details;

      const filter = encodeURIComponent(`RequestForQuotation eq '${quote(initialNo)}'`);
      try {
        const bidderRows = rows(await Portal.rfqOdata('Bidders_Pending_with_Quotation', {
          query: `?$filter=${filter}&$select=RequestForQuotation,Supplier,SupplierName&$top=500`
        }));
        if (!form.isConnected) return;
        const bidders = new Map(bidderRows.filter(row => row.Supplier).map(row => [row.Supplier, row]));
        supplierSelect.replaceChildren(new Option(bidders.size ? 'Select supplier' : 'No suppliers available', ''));
        for (const bidder of bidders.values()) supplierSelect.add(new Option(`${bidder.SupplierName || bidder.Supplier} (${bidder.Supplier})`, bidder.Supplier));
        supplierSelect.addEventListener('change', () => { form.elements.namedItem('SupplierNumber').value = supplierSelect.value; });
        supplierSelect.disabled = !bidders.size;
        setEditable(editable);
      } catch (error) {
        supplierSelect.options[0].text = 'Could not load suppliers';
        status.textContent = error.message;
      }
      await details;
    } catch (error) {
      message.textContent = `Could not load quotation: ${error.message}`;
    }
  }
  window.RfqQuotation = { render, renderList, chargeFields, showUploadDialog, attachmentSection, bindAttachmentSection, quotationSectionTabs, bindQuotationSections };
})();
