(() => {
  const esc=Portal.escapeHtml;
  const rows=value=>{const data=value?.d||value;return Array.isArray(data?.results)?data.results:Array.isArray(data)?data:(data?[data]:[])};
  const quote=value=>String(value||'').replace(/'/g,"''");
  const date=value=>{const match=String(value||'').match(/^\/Date\((\d+)/);const parsed=match?new Date(Number(match[1])):new Date(value);return Number.isNaN(parsed.getTime())?'':parsed.toISOString().slice(0,10)};
  function showResultModal(number,result){const root=Portal.$('#dialog-root');const trigger=document.activeElement;const items=result.itemResults||[];root.innerHTML=`<div class="modal fade quotation-result-modal" tabindex="-1" aria-labelledby="quotation-result-title" aria-hidden="true"><div class="modal-dialog modal-dialog-centered"><div class="modal-content"><div class="modal-header"><h2 class="modal-title fs-5" id="quotation-result-title">Quotation saved</h2><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div><div class="modal-body"><div class="quotation-result-number"><span>Quotation No.</span><strong>${esc(number||'—')}</strong></div><h3>Item patch status</h3><div class="rfq-table-wrap"><table class="table rfq-table quotation-result-items"><thead><tr><th>Item</th><th>Patch Status</th><th>Net Price</th></tr></thead><tbody>${items.length?items.map(item=>`<tr><td>${esc(item.item||'—')}</td><td><span class="quotation-patch-success">Patched and verified</span></td><td>${esc(item.price||'—')} ${esc(item.currency||'')}</td></tr>`).join(''):'<tr><td colspan="3" class="rfq-empty">No item price was provided.</td></tr>'}</tbody></table></div></div><div class="modal-footer"><button type="button" class="button-primary" data-result-close>Close</button></div></div></div></div>`;const element=root.firstElementChild;if(!window.bootstrap?.Modal){element.removeAttribute('aria-hidden');element.style.display='block';element.classList.add('show');const backdrop=document.createElement('div');backdrop.className='modal-backdrop fade show';document.body.append(backdrop);document.body.classList.add('modal-open');const close=()=>{element.classList.remove('show');element.style.display='none';backdrop.remove();document.body.classList.remove('modal-open');root.replaceChildren();if(trigger?.isConnected)trigger.focus()};element.querySelectorAll('[data-bs-dismiss="modal"],[data-result-close]').forEach(button=>button.addEventListener('click',close));element.addEventListener('click',event=>{if(event.target===element)close()});element.addEventListener('keydown',event=>{if(event.key==='Escape')close()});return}const modal=window.bootstrap.Modal.getOrCreateInstance(element);element.querySelector('[data-result-close]').addEventListener('click',()=>modal.hide());element.addEventListener('hidden.bs.modal',()=>{root.replaceChildren();if(trigger?.isConnected)trigger.focus()},{once:true});modal.show()}
  async function render(content,initial={},back=()=>{},revisionNumber=''){
    const initialNo=String(initial.RequestForQuotation||'');
    const title = revisionNumber ? 'Revise Quotation' : 'Submit Quotation';
    Portal.setRoute('rfq', title, revisionNumber || initialNo);
    Portal.$('#page-title').textContent = title;
    Portal.$('#page-subtitle').textContent = revisionNumber ? `Supplier quotation ${revisionNumber}` : 'Prepare your supplier quotation';
    Portal.$('#view-label').textContent = 'SUPPLIER RFQ DETAILS';
    content.innerHTML=`<div class="rfq-toolbar"><button type="button" class="button-secondary" data-q-back>‹ &nbsp;Return</button></div><p class="rfq-message" data-q-message role="status" aria-live="polite">Loading your assigned RFQs…</p><form class="card rfq-card rfq-quote-form" data-q-form data-warn-unsaved hidden><div class="rfq-quote-grid"><label>RFQ Number<select class="form-control" name="RFQNumber" required><option value="">Select RFQ</option></select></label><label>RFQ Status<input class="form-control" name="RFQStatus" readonly></label><label>Supplier<input class="form-control" name="SupplierName" readonly></label><label>RFQ Due Date<input class="form-control" name="RFQdueDate" type="date" readonly></label><label>Quotation Submission Date<input class="form-control" name="QuotationSubmissionDate" type="date" required></label><label>Currency<input class="form-control" name="Currency" maxlength="5" readonly></label><label>Payment Terms<input class="form-control" name="PaymentTerms" maxlength="4"></label><label>Supply From Location<input class="form-control" name="SupplyLocation" maxlength="28"></label><label>Quotation Valid Till<input class="form-control" name="QuotationValidTill" type="date"></label><label>Freight / Incoterms<input class="form-control" name="FreightIncoterms" maxlength="3"></label><label class="wide">Header Remarks<textarea class="form-control" name="HeaderRemarks" maxlength="500" rows="2"></textarea></label></div><h2>Quotation Items</h2><div class="rfq-table-wrap"><table class="table rfq-table rfq-quote-items"><thead><tr><th>Item</th><th>Description</th><th>Requested Qty</th><th>Quoted Qty</th><th>Price</th><th>Expected Delivery</th><th>Special Conditions</th></tr></thead><tbody data-q-items><tr><td colspan="7" class="rfq-empty">Select an RFQ.</td></tr></tbody></table></div><p class="rfq-message" data-q-status role="status" aria-live="polite"></p><div class="rfq-quote-actions"><button type="button" class="button-secondary" data-q-draft>Save Draft</button><button type="submit" class="button-primary">Submit Quotation</button></div></form>`;
    const form = content.querySelector('[data-q-form]');
    const select = form.elements.RFQNumber;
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
      form.reset();
      select.value = number;
      form.elements.QuotationSubmissionDate.readOnly = false;
      form.elements.QuotationSubmissionDate.removeAttribute('max');
      renderItems([]);
      setEditable(false);
      status.textContent = '';
      message.textContent = number ? 'Checking for an existing quotation?' : 'Select an RFQ to prepare your quotation.';
      if (!number) return;
      try {
        const { results } = await tracking.fetchData('', { rfq: number });
        if (id !== loadId || !form.isConnected) return;
        if (results.length) {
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
          Portal.rfqOdata('RFQ_Bidder', { query: `?$filter=${filter}&$select=SupplierName&$top=1` })
        ]);
        if (id !== loadId || !form.isConnected) return;
        const header = rows(headers)[0];
        if (!header) throw new Error('The RFQ could not be found.');
        form.elements.SupplierName.value = rows(supplier)[0]?.SupplierName || '';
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
      payload.RFQNumber = select.value;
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
      select.disabled = true;
      setEditable(true);
      status.textContent = 'Saving quotation in SAP?';
      try {
        const response = await fetch('/api/rfq/quotation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Supplier-Access-Token': token },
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
        select.disabled = Boolean(revisionNumber);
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
        select.disabled = true;
        showSaved(saved);
        setEditable(true);
        message.textContent = 'In Preparation';
        return;
      }
      const suffix = initialNo ? `&$filter=${encodeURIComponent(`RequestForQuotation eq '${quote(initialNo)}'`)}` : '';
      const assigned = rows(await Portal.rfqSupplierList({ query: `?$top=100${suffix}` }));
      if (!form.isConnected) return;
      for (const row of assigned) select.add(new Option(`${row.RequestForQuotation} ? ${row.RFQDescription || ''}`, row.RequestForQuotation));
      select.addEventListener('change', () => load(select.value));
      form.hidden = false;
      if (initialNo && assigned.some(row => String(row.RequestForQuotation) === initialNo)) await load(initialNo);
      else message.textContent = assigned.length ? 'Select an RFQ to prepare your quotation.' : 'No assigned RFQs are available.';
    } catch (error) {
      message.textContent = `Could not load quotation: ${error.message}`;
    }
  }
  window.RfqQuotation = { render };
})();
