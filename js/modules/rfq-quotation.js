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
    content.innerHTML=`<div class="rfq-toolbar${revisionNumber ? ' quotation-revision-toolbar' : ''}"><button type="button" class="button-secondary" data-q-back>‹ &nbsp;Return</button>${revisionNumber ? '<span class="quotation-version">Current Version <strong data-q-version></strong></span>' : ''}</div><p class="rfq-message" data-q-message role="status" aria-live="polite"></p><form class="card rfq-card rfq-quote-form" data-q-form data-warn-unsaved hidden><div class="rfq-quote-grid"><label>RFQ Number<input class="form-control" name="RFQNumber" value="${esc(initialNo)}" readonly></label><label>RFQ Status<input class="form-control" name="RFQStatus" readonly></label><label>Supplier${company && !revisionNumber ? '<select class="form-control" name="Supplier" required disabled><option value="">Loading suppliers?</option></select>' : '<input class="form-control" name="SupplierName" readonly>'}</label><label>RFQ Due Date<input class="form-control" name="RFQdueDate" type="date" readonly></label><label>Quotation Submission Date<input class="form-control" name="QuotationSubmissionDate" type="date" required></label><label>Currency<input class="form-control" name="Currency" maxlength="5" readonly></label><label>Payment Terms<input class="form-control" name="PaymentTerms" maxlength="4"></label><label>Supply From Location<input class="form-control" name="SupplyLocation" maxlength="28"></label><label>Quotation Valid Till<input class="form-control" name="QuotationValidTill" type="date"></label><label>Freight / Incoterms<input class="form-control" name="FreightIncoterms" maxlength="3"></label>${chargeFields()}<label class="wide">Header Remarks<textarea class="form-control" name="HeaderRemarks" maxlength="500" rows="2"></textarea></label></div><h2>Quotation Items</h2><div class="rfq-table-wrap"><table class="table rfq-table rfq-quote-items"><thead><tr><th>Item</th><th>Description</th><th>Requested Qty</th><th>Quoted Qty</th><th>Price</th><th>Expected Delivery</th><th>Special Conditions</th></tr></thead><tbody data-q-items><tr><td colspan="7" class="rfq-empty">Select an RFQ.</td></tr></tbody></table></div><p class="rfq-message" data-q-status role="status" aria-live="polite"></p><div class="rfq-quote-actions"><button type="button" class="button-secondary" data-q-draft>Save Draft</button><button type="submit" class="button-primary">Submit Quotation</button></div></form>`;
    const form = content.querySelector('[data-q-form]');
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

    function showSaved({ header, items }) {
      content.querySelector('[data-q-version]').textContent = header.VersionNo ?? '—';
      form.elements.SupplierName.value = header.Supplier;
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
  window.RfqQuotation = { render, renderList, chargeFields };
})();
