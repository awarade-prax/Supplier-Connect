(() => {
  const esc=Portal.escapeHtml;
  const rows=value=>{const data=value?.d||value;return Array.isArray(data?.results)?data.results:Array.isArray(data)?data:(data?[data]:[])};
  const quote=value=>String(value||'').replace(/'/g,"''");
  const date=value=>{const match=String(value||'').match(/^\/Date\((\d+)/);const parsed=match?new Date(Number(match[1])):new Date(value);return Number.isNaN(parsed.getTime())?'':parsed.toISOString().slice(0,10)};
  function renderCompanyList(content,back=()=>{},page=1){
    const pageSize=50;let query=`?$top=${pageSize}&$skip=${(page-1)*pageSize}&$orderby=CreationDate desc`;
    Portal.setRoute('rfq','Submit Quotation');Portal.$('#page-title').textContent='Submit Quotation';Portal.$('#page-subtitle').textContent='Select an open RFQ to prepare a supplier quotation';Portal.$('#view-label').textContent='COMPANY RFQ DETAILS';
    content.innerHTML=`<div class="rfq-toolbar"><button type="button" class="button-secondary" data-company-q-back>‹ &nbsp;Return to RFQs &amp; Quotes</button><button type="button" class="button-secondary" data-company-q-refresh>Refresh</button></div><section class="card rfq-card rfq-list-card"><div class="rfq-list-heading"><div><h2>Open Requests for Quotation</h2><p>Select an RFQ to continue to its quotation form.</p></div></div><p class="rfq-message" data-company-q-message role="status" aria-live="polite">Loading open RFQs…</p><div class="rfq-table-wrap"><table class="table rfq-table rfq-list-table"><thead><tr><th>RFQ</th><th>Type</th><th>Description</th><th>Purchasing Organization</th><th>Purchasing Group</th><th>Company Code</th><th>Currency</th><th>Target Value</th><th>Quotation Deadline</th><th>Created By</th><th>Created On</th><th></th></tr></thead><tbody data-company-q-rows></tbody></table></div><div class="rfq-pagination"><span data-company-q-count></span><div><button type="button" class="button-secondary" data-company-q-prev>Previous</button><span data-company-q-page>Page ${page}</span><button type="button" class="button-secondary" data-company-q-next>Next</button></div></div></section>`;
    content.querySelector('[data-company-q-back]').addEventListener('click',back);content.querySelector('[data-company-q-refresh]').addEventListener('click',()=>load());content.querySelector('[data-company-q-prev]').addEventListener('click',()=>{if(page>1)renderCompanyList(content,back,page-1)});content.querySelector('[data-company-q-next]').addEventListener('click',()=>renderCompanyList(content,back,page+1));
    async function load(){const message=content.querySelector('[data-company-q-message]');message.textContent='Loading open RFQs…';try{const response=await Portal.rfqOdata('Open_RFQ',{query});const data=response?.d||response;const items=Array.isArray(data?.results)?data.results:Array.isArray(data)?data:[];const body=content.querySelector('[data-company-q-rows]');body.innerHTML=items.length?items.map(row=>`<tr data-company-q-row="${esc(row.RequestForQuotation)}"><td><strong>${esc(row.RequestForQuotation||'')}</strong></td><td>${esc(row.RFQType||'—')}</td><td>${esc(row.RFQDescription||'—')}</td><td>${esc(row.PurchasingOrganization||'—')}</td><td>${esc(row.PurchasingGroup||'—')}</td><td>${esc(row.CompanyCode||'—')}</td><td>${esc(row.DocumentCurrency||'—')}</td><td>${esc(row.TargetValue||'—')}</td><td>${esc(date(row.QuotationDeadline)||'—')}</td><td>${esc(row.UserFullName||row.USerFullName||row.CreatedBy||'—')}</td><td>${esc(date(row.CreationDate)||'—')}</td><td><button type="button" class="rfq-open" data-company-q-open="${esc(row.RequestForQuotation)}" aria-label="Submit quotation for RFQ ${esc(row.RequestForQuotation)}">›</button></td></tr>`).join(''):'<tr><td colspan="12" class="rfq-empty">No open RFQs found.</td></tr>';const count=Number(data?.__count||items.length);message.textContent=items.length?`Loaded ${items.length} open RFQ${items.length===1?'':'s'} on this page.`:'No open RFQs found.';content.querySelector('[data-company-q-count]').textContent=`${count} open RFQ${count===1?'':'s'}`;content.querySelector('[data-company-q-prev]').disabled=page<=1;content.querySelector('[data-company-q-next]').disabled=page*pageSize>=count;const open=id=>{Portal.setRoute('rfq','Submit Quotation',id);window.RfqQuotation.render(content,{RequestForQuotation:id},()=>renderCompanyList(content,back,page),'',true)};body.querySelectorAll('[data-company-q-open]').forEach(button=>button.addEventListener('click',()=>open(button.dataset.companyQOpen)));body.querySelectorAll('tr[data-company-q-row]').forEach(row=>row.addEventListener('click',event=>{if(event.target.closest('button,a,input,select'))return;open(row.dataset.companyQRow)}));}catch(error){const message=content.querySelector('[data-company-q-message]');if(message)message.textContent=`Could not load open RFQs: ${error.message}`;}}
    load();
  }
  function showResultModal(number,result){const root=Portal.$('#dialog-root');const trigger=document.activeElement;const items=result.itemResults||[];root.innerHTML=`<div class="modal fade quotation-result-modal" tabindex="-1" aria-labelledby="quotation-result-title" aria-hidden="true"><div class="modal-dialog modal-dialog-centered"><div class="modal-content"><div class="modal-header"><h2 class="modal-title fs-5" id="quotation-result-title">Quotation saved</h2><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div><div class="modal-body"><div class="quotation-result-number"><span>Quotation No.</span><strong>${esc(number||'—')}</strong></div><h3>Item patch status</h3><div class="rfq-table-wrap"><table class="table rfq-table quotation-result-items"><thead><tr><th>Item</th><th>Patch Status</th><th>Net Price</th></tr></thead><tbody>${items.length?items.map(item=>`<tr><td>${esc(item.item||'—')}</td><td><span class="quotation-patch-success">Patched and verified</span></td><td>${esc(item.price||'—')} ${esc(item.currency||'')}</td></tr>`).join(''):'<tr><td colspan="3" class="rfq-empty">No item price was provided.</td></tr>'}</tbody></table></div></div><div class="modal-footer"><button type="button" class="button-primary" data-result-close>Close</button></div></div></div></div>`;const element=root.firstElementChild;if(!window.bootstrap?.Modal){element.removeAttribute('aria-hidden');element.style.display='block';element.classList.add('show');const backdrop=document.createElement('div');backdrop.className='modal-backdrop fade show';document.body.append(backdrop);document.body.classList.add('modal-open');const close=()=>{element.classList.remove('show');element.style.display='none';backdrop.remove();document.body.classList.remove('modal-open');root.replaceChildren();if(trigger?.isConnected)trigger.focus()};element.querySelectorAll('[data-bs-dismiss="modal"],[data-result-close]').forEach(button=>button.addEventListener('click',close));element.addEventListener('click',event=>{if(event.target===element)close()});element.addEventListener('keydown',event=>{if(event.key==='Escape')close()});return}const modal=window.bootstrap.Modal.getOrCreateInstance(element);element.querySelector('[data-result-close]').addEventListener('click',()=>modal.hide());element.addEventListener('hidden.bs.modal',()=>{root.replaceChildren();if(trigger?.isConnected)trigger.focus()},{once:true});modal.show()}
  async function render(content,initial={},back=()=>{},revisionNumber='',company=false){
    const initialNo=String(initial.RequestForQuotation||'');
    const title = revisionNumber ? 'Revise Quotation' : 'Submit Quotation';
    Portal.setRoute('rfq', title, revisionNumber || initialNo);
    Portal.$('#page-title').textContent = title;
    Portal.$('#page-subtitle').textContent = revisionNumber ? `Supplier quotation ${revisionNumber}` : 'Prepare your supplier quotation';
    Portal.$('#view-label').textContent = company ? 'COMPANY RFQ DETAILS' : 'SUPPLIER RFQ DETAILS';
    content.innerHTML=`<div class="rfq-toolbar"><button type="button" class="button-secondary" data-q-back>‹ &nbsp;Return</button></div><p class="rfq-message" data-q-message role="status" aria-live="polite"></p><form class="card rfq-card rfq-quote-form" data-q-form data-warn-unsaved hidden><div class="rfq-quote-grid">${company?'<label>RFQ Number<input class="form-control" name="RFQNumberDisplay" readonly></label>':'<label>RFQ Number<select class="form-control" name="RFQNumber" required><option value="">Select RFQ</option></select></label>'}<label>RFQ Status<input class="form-control" name="RFQStatus" readonly></label><label>Supplier<input class="form-control" name="SupplierName" readonly></label><label>RFQ Due Date<input class="form-control" name="RFQdueDate" type="date" readonly></label><label>Quotation Submission Date<input class="form-control" name="QuotationSubmissionDate" type="date" required></label><label>Currency<input class="form-control" name="Currency" maxlength="5" readonly></label><label>Payment Terms<input class="form-control" name="PaymentTerms" maxlength="4"></label><label>Supply From Location<input class="form-control" name="SupplyLocation" maxlength="28"></label><label>Quotation Valid Till<input class="form-control" name="QuotationValidTill" type="date"></label><label>Freight / Incoterms<input class="form-control" name="FreightIncoterms" maxlength="3"></label><label class="wide">Header Remarks<textarea class="form-control" name="HeaderRemarks" maxlength="500" rows="2"></textarea></label></div><h2>Quotation Items</h2><div class="rfq-table-wrap"><table class="table rfq-table rfq-quote-items"><thead><tr><th>Item</th><th>Description</th><th>Requested Qty</th><th>Quoted Qty</th><th>Price</th><th>Expected Delivery</th><th>Special Conditions</th></tr></thead><tbody data-q-items><tr><td colspan="7" class="rfq-empty">Select an RFQ.</td></tr></tbody></table></div><p class="rfq-message" data-q-status role="status" aria-live="polite"></p><div class="rfq-quote-actions"><button type="button" class="button-secondary" data-q-draft>Save Draft</button><button type="submit" class="button-primary">Submit Quotation</button></div></form>`;
    const form = content.querySelector('[data-q-form]');
    const select = form.elements.RFQNumber || null;
    const message = content.querySelector('[data-q-message]');
    const status = content.querySelector('[data-q-status]');
    const fields = [...form.querySelectorAll('.rfq-quote-grid input, .rfq-quote-grid textarea')];
    const actions = form.querySelector('.rfq-quote-actions');
    const token = new URLSearchParams(location.search).get('token') || '';
    const tracking = window.QuotationTracking;
    let itemSource = [];
    let editable = false;
    let saving = false;
    let loadId = 0;

    content.querySelector('[data-q-back]').addEventListener('click', back);

    function setEditable(value) {
      editable = value;
      for (const field of fields) field.disabled = !value;
      for (const field of form.querySelectorAll('[data-q-row] input')) field.disabled = !value;
      actions.hidden = !value;
      if (revisionNumber) {
        form.elements.HeaderRemarks.readOnly = true;
        for (const field of form.querySelectorAll('[name=qty], [name=delivery], [name=conditions]')) field.readOnly = true;
      }
      for (const button of actions.querySelectorAll('button')) button.disabled = !value || saving;
    }

    function renderItems(items, savedItems = []) {
      itemSource = items;
      const itemKey = value => String(value || '').replace(/^0+/, '');
      form.querySelector('[data-q-items]').innerHTML = items.length ? items.map((item, i) => {
        const saved = savedItems.find(row => itemKey(row.RequestForQuotationItem || row.SupplierQuotationItem) === itemKey(item.RequestForQuotationItem));
        return `<tr data-q-row="${i}"><td>${esc(item.RequestForQuotationItem || '')}</td><td>${esc(item.ShortText || item.Material || '')}</td><td>${esc(item.RequestedQuantity || '')}</td><td><input class="form-control" type="number" min="0" step="0.001" name="qty" value="${esc(saved?.ScheduleLineOrderQuantity ?? item.RequestedQuantity ?? '')}" aria-label="Quoted quantity"></td><td><input class="form-control" type="number" min="0" step="0.01" name="price" value="${esc(String(saved?.NetPriceAmount ?? '').replace(/(\.\d{2})0+$/, '$1'))}" aria-label="Price"></td><td><input class="form-control" type="date" name="delivery" value="${esc(date(saved?.ScheduleLineDeliveryDate || item.DeliveryDate))}" aria-label="Expected delivery"></td><td><input class="form-control" maxlength="500" name="conditions" aria-label="Special conditions"></td></tr>`;
      }).join('') : '<tr><td colspan="7" class="rfq-empty">No quotation items found.</td></tr>';
    }

    function showSaved({ header, items }) {
      form.elements.SupplierName.value = header.Supplier;
      form.elements.RFQdueDate.value = date(header.QuotationLatestSubmissionDate);
      form.elements.QuotationSubmissionDate.value = date(header.QuotationSubmissionDate);
      form.elements.QuotationSubmissionDate.readOnly = true;
      form.elements.Currency.value = header.DocumentCurrency || '';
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
      const id = ++loadId;
      const selectedSupplier = company ? form.elements.Supplier?.value || form.dataset.supplier || '' : '';
      if (company) {
        form.reset();
        form.elements.RFQNumberDisplay.value = number || initialNo;
        if (form.elements.Supplier) form.elements.Supplier.value = selectedSupplier;
        form.dataset.supplier = selectedSupplier;
      } else {
        form.reset();
        select.value = number;
      }
      form.elements.QuotationSubmissionDate.readOnly = false;
      form.elements.QuotationSubmissionDate.removeAttribute('max');
      renderItems([]);
      setEditable(false);
      status.textContent = '';
      message.textContent = number ? 'Checking for an existing quotation?' : 'Select an RFQ to prepare your quotation.';
      if (!number) return;
      try {
        if (company) {
          if (!form.dataset.supplier) { message.textContent = 'Select a supplier for this RFQ.'; return; }
          const response = await fetch(`/company/api/quotations?rfq=${encodeURIComponent(number)}&supplier=${encodeURIComponent(form.dataset.supplier)}`, { headers: { Accept: 'application/json' } });
          const result = await response.json().catch(() => ({}));
          if (!response.ok && response.status !== 401 && response.status !== 503) throw new Error(result.error || `Quotation lookup failed (${response.status}).`);
          if (result.results?.length) {
            const existing = result.results[0];
            message.textContent = `Quotation ${existing.SupplierQuotation} already exists for this supplier and RFQ (${tracking.statusText(existing.QTNLifecycleStatus)}).`;
            return;
          }
        }
        const { results } = company ? { results: [] } : await tracking.fetchData('', { rfq: number });
        if (!company && (id !== loadId || !form.isConnected)) return;
        if (!company && results.length) {
          const existing = await tracking.fetchData(results[0].SupplierQuotation);
          if (id !== loadId || !form.isConnected) return;
          showSaved(existing);
          setEditable(false);
          const header = existing.header;
          message.textContent = `Quotation ${header.SupplierQuotation} already exists for this RFQ (${tracking.statusText(header.QTNLifecycleStatus)}).`;
          if (header.QTNLifecycleStatus === '01') message.append(' ', reviseLink(header.SupplierQuotation));
          return;
        }
        const filter = encodeURIComponent(`RequestForQuotation eq '${quote(number)}'`);
        const [headers, items, supplier] = await Promise.all([
          Portal.rfqOdata('RFQ_Header', { query: `?$filter=${filter}&$top=1` }),
          Portal.rfqOdata('RFQ_Item', { query: `?$filter=${filter}&$top=500` }),
          company ? Promise.resolve(null) : Portal.rfqOdata('RFQ_Bidder', { query: `?$filter=${filter}&$select=SupplierName&$top=1` })
        ]);
        if (!company && (id !== loadId || !form.isConnected)) return;
        const header = rows(headers)[0];
        if (!header) throw new Error('The RFQ could not be found.');
        if (company) {
          form.elements.RFQNumberDisplay.value = number;
          form.elements.SupplierName.value = form.elements.Supplier.selectedOptions[0]?.textContent || '';
          form.elements.Supplier.disabled = false;
        } else form.elements.SupplierName.value = rows(supplier)[0]?.SupplierName || '';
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
        if (id === loadId && form.isConnected) message.textContent = `Could not load quotation: ${error.message}`;
      }
    }

    function reviseLink(number) {
      const link = document.createElement('a');
      link.href = `#/rfq/revise-quotation/${encodeURIComponent(number)}`;
      link.textContent = 'Revise Quotation';
      return link;
    }

    async function save(code, event) {
      event?.preventDefault();
      if (!editable || saving || !form.reportValidity()) return;
      const payload = Object.fromEntries(new FormData(form));
      delete payload.SupplierName;
      payload.RFQNumber = company ? initialNo : select.value;
      payload.Status = code;
      if (revisionNumber) payload.SupplierQuotation = revisionNumber;
      payload.Items = [...form.querySelectorAll('[data-q-row]')].map((row, i) => ({
        RFQItem: itemSource[i].RequestForQuotationItem,
        QuotedQuantity: row.querySelector('[name=qty]').value,
        Price: row.querySelector('[name=price]').value,
        DeliveryDate: row.querySelector('[name=delivery]').value,
        SpecialConditions: row.querySelector('[name=conditions]').value
      }));
      if (company) payload.Supplier = String(form.dataset.supplier || '');
      saving = true;
      if (select) select.disabled = true;
      if (company && form.elements.Supplier) form.elements.Supplier.disabled = true;
      setEditable(true);
      status.textContent = 'Saving quotation in SAP?';
      try {
        const response = await fetch(company ? '/api/company/rfq/quotation' : '/api/rfq/quotation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(company ? {} : { 'X-Supplier-Access-Token': token }) },
          body: JSON.stringify(payload)
        });
        const result = await response.json().catch(() => ({}));
        if (!form.isConnected) return;
        if (!response.ok) {
          if (response.status === 409 || (!revisionNumber && result.supplierQuotation)) {
            setEditable(false);
            if (!revisionNumber) await load(payload.RFQNumber);
          }
          throw new Error(result.error || `Save failed (${response.status})`);
        }
        Portal.markFormClean(form);
        showResultModal(result.supplierQuotation, result);
        setEditable(Boolean(revisionNumber) && result.status === '01');
        status.textContent = `Quotation ${result.supplierQuotation} ${result.status === '01' ? 'saved In Preparation' : tracking.statusText(result.status)}.`;
        if (!revisionNumber && result.status === '01') status.append(' ', reviseLink(result.supplierQuotation));
        if (result.warnings?.length) status.append(' ', result.warnings.join(' '));
      } catch (error) {
        status.textContent = `Could not save quotation: ${error.message}`;
      } finally {
        saving = false;
        if (select) select.disabled = Boolean(revisionNumber);
        if (company && form.elements.Supplier) form.elements.Supplier.disabled = false;
        setEditable(editable);
      }
    }

    form.querySelector('[data-q-draft]').addEventListener('click', () => save('01'));
    form.addEventListener('submit', event => save('02', event));
    setEditable(false);
    try {
      if (revisionNumber) {
        const saved = await tracking.fetchData(revisionNumber, { mode: 'revise' });
        if (!form.isConnected) return;
        select.add(new Option(saved.header.RequestForQuotation, saved.header.RequestForQuotation));
        select.value = saved.header.RequestForQuotation;
        if (select) select.disabled = true;
        showSaved(saved);
        setEditable(true);
        message.textContent = 'In Preparation';
        return;
      }
      const suffix = initialNo ? `&$filter=${encodeURIComponent(`RequestForQuotation eq '${quote(initialNo)}'`)}` : '';
      const assigned = company
        ? (initialNo ? [{ RequestForQuotation: initialNo }] : [])
        : rows(await Portal.rfqSupplierList({ query: `?$top=100${suffix}` }));
      if (!form.isConnected) return;
      if (select) for (const row of assigned) select.add(new Option(`${row.RequestForQuotation} — ${row.RFQDescription || ''}`, row.RequestForQuotation));
      if (company) {
        const supplierLabel = form.querySelector('[name=SupplierName]').closest('label');
        supplierLabel.innerHTML = 'Supplier<select class="form-control" name="Supplier" required><option value="">Select supplier</option></select>';
        const supplierSelect = form.elements.Supplier;
        supplierSelect.addEventListener('change', () => { form.dataset.supplier = supplierSelect.value; if (initialNo) load(initialNo); });
        const loadSuppliers = async () => {
          supplierSelect.innerHTML = '<option value="">Loading suppliers…</option>';
          supplierSelect.disabled = true;
          try {
            const bidderRows = rows(await Portal.rfqOdata('Bidders_Pending_with_Quotation', { query: `?$filter=${encodeURIComponent(`RequestForQuotation eq '${quote(initialNo)}'`)}&$select=RequestForQuotation,Supplier,SupplierName&$top=500` }));
            supplierSelect.innerHTML = '<option value="">Select supplier</option>';
            for (const bidder of bidderRows) supplierSelect.add(new Option(`${bidder.SupplierName || bidder.Supplier} (${bidder.Supplier})`, bidder.Supplier));
            supplierSelect.disabled = false;
          } catch (error) { supplierSelect.innerHTML = `<option value="">Could not load suppliers: ${esc(error.message)}</option>`; }
          form.dataset.supplier = supplierSelect.value;
        };
        if (select) select.addEventListener('change', async () => {
          await loadSuppliers();
          if (supplierSelect.value && initialNo) await load(initialNo);
        });
        form.loadSuppliers = loadSuppliers;
      }
      if (!company) select.addEventListener('change', () => load(select.value));
      form.hidden = false;
      if (initialNo && company && assigned.some(row => String(row.RequestForQuotation) === initialNo)) {
        await form.loadSuppliers();
      }
      if (initialNo && assigned.some(row => String(row.RequestForQuotation) === initialNo)) {
        if (!company) await load(initialNo);
        else { form.elements.RFQNumberDisplay.value = initialNo; if (form.elements.Supplier.value) await load(initialNo); }
      }
      else message.textContent = assigned.length ? 'Select an RFQ to prepare your quotation.' : 'No assigned RFQs are available.';
    } catch (error) {
      message.textContent = `Could not load quotation: ${error.message}`;
    }
  }
  window.RfqQuotation = { render, renderCompanyList };
})();
