(() => {
  function render(content, back) {
    Portal.$('#page-title').textContent = 'Quotation Comparison';
    Portal.$('#page-subtitle').textContent = 'Find an RFQ with supplier quotation data';
    Portal.$('#view-label').textContent = 'COMPANY VIEW';
    content.innerHTML = `
      <div class="rfq-toolbar">
        <button type="button" class="button-secondary" data-comparison-back>Return to RFQs &amp; Quotes</button>
      </div>
      <section class="card rfq-card">
        <form class="rfq-comparison-form" autocomplete="off">
          <div class="rfq-comparison-field">
            <label for="comparison-rfq" class="form-label">RFQ Number</label>
            <input id="comparison-rfq" name="rfqNumber" class="form-control" type="text"
              role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="comparison-rfq-options">
            <div id="comparison-rfq-options" class="rfq-comparison-options" role="listbox" aria-label="Matching RFQs" hidden></div>
            <p class="rfq-message mb-0" role="status"></p>
          </div>
          <button type="submit" class="button-primary">Go</button>
        </form>
      </section>`;
    content.querySelector('[data-comparison-back]').addEventListener('click', back);
    const form = content.querySelector('form');
    const input = form.elements.rfqNumber;
    const list = content.querySelector('[role=listbox]');
    const status = form.querySelector('[role=status]');
    let selected = -1;
    let timer;
    let request;
    let comparisonRows = [];

    function close() {
      clearTimeout(timer);
      request?.abort();
      selected = -1;
      list.hidden = true;
      list.replaceChildren();
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }

    function pick(option) {
      input.value = option.dataset.rfqNumber;
      status.textContent = '';
      close();
    }

    async function suggest(prefix) {
      if (!input.isConnected) return;
      const controller = new AbortController();
      request = controller;
      status.textContent = 'Searching RFQs…';
      try {
        const query = new URLSearchParams({ search: prefix });
        const response = await fetch(`/api/company/rfq/quotation-comparison/suggestions?${query}`, { signal: controller.signal });
        const data = await response.json();
        if (controller.signal.aborted || !input.isConnected) return;
        if (!response.ok) throw new Error(data.error || 'Could not load RFQ suggestions.');
        const table = document.createElement('table');
        table.className = 'rfq-comparison-suggestion-table';
        table.innerHTML = '<thead><tr><th>RFQ</th><th>Purch. Doc. Category</th><th>RFQ Description</th><th>Company Code</th><th>Purchasing Organization</th><th>Created By</th></tr></thead><tbody></tbody>';
        data.results.forEach((row, index) => {
          const option = document.createElement('tr');
          option.id = `comparison-rfq-option-${index}`;
          option.setAttribute('role', 'option');
          option.setAttribute('aria-selected', 'false');
          option.dataset.rfqNumber = row.RFQNumber;
          option.className = 'rfq-comparison-suggestion-row';
          option.innerHTML = `<td>${escapeHtml(row.RFQNumber)}</td><td>${escapeHtml(row.PurchasingDocumentCategory || '—')}</td><td>${escapeHtml(row.RFQDescription || '—')}</td><td>${escapeHtml(row.CompanyCode || '—')}</td><td>${escapeHtml(row.PurchasingOrganization || '—')}</td><td>${escapeHtml(row.CreatedByUser || '—')}</td>`;
          option.addEventListener('pointerdown', event => event.preventDefault());
          option.addEventListener('click', () => pick(option));
          table.tBodies[0].append(option);
        });
        list.replaceChildren(table);
        list.hidden = !list.children.length;
        input.setAttribute('aria-expanded', String(!list.hidden));
        status.textContent = list.hidden ? 'No matching RFQ numbers found.' : '';
      } catch (error) {
        if (!controller.signal.aborted && input.isConnected) status.textContent = error.message;
      }
    }

    function scheduleSuggestions() {
      close();
      status.textContent = '';
      const prefix = input.value.trim();
      if (!prefix) return;
      if (prefix.length > 40) { status.textContent = 'Enter up to 40 characters.'; return; }
      timer = setTimeout(() => suggest(prefix), 250);
    }
    input.addEventListener('input', scheduleSuggestions);
    input.addEventListener('focus', scheduleSuggestions);
    form.addEventListener('focusout', event => {
      if (event.target === input) {
        close();
        status.textContent = '';
      }
    });
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        close();
        status.textContent = '';
      } else if (!list.hidden && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        const options = list.querySelectorAll('[role=option]');
        options[selected]?.setAttribute('aria-selected', 'false');
        const last = options.length - 1;
        selected = event.key === 'ArrowDown' ? (selected >= last ? 0 : selected + 1) : (selected <= 0 ? last : selected - 1);
        const option = options[selected];
        option.setAttribute('aria-selected', 'true');
        input.setAttribute('aria-activedescendant', option.id);
        option.scrollIntoView({ block: 'nearest' });
      } else if (event.key === 'Enter' && selected >= 0) {
        event.preventDefault();
        pick(list.querySelectorAll('[role=option]')[selected]);
      }
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      close();
      loadComparison();
    });

    async function loadComparison() {
      const rfqNumber = input.value.trim();
      if (!/^\d{1,10}$/.test(rfqNumber)) { status.textContent = 'Enter an RFQ number or choose a suggestion.'; return; }
      status.textContent = 'Loading comparison…';
      let output = content.querySelector('[data-comparison-results]');
      if (!output) { output = document.createElement('section'); output.className = 'card rfq-card rfq-comparison-results'; output.dataset.comparisonResults = ''; content.append(output); }
      output.innerHTML = '<p class="mb-0">Loading quotation data…</p>';
      try {
        const response = await fetch(`/api/company/rfq/quotation-comparison?rfqNumber=${encodeURIComponent(rfqNumber)}`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not load comparison data.');
        if (!data.results.length) { output.innerHTML = '<p class="mb-0">No quotation data found for this RFQ.</p>'; status.textContent = ''; return; }
        comparisonRows = data.results;
        output.innerHTML = renderComparison(data.results);
        output.querySelector('[data-export-comparison]').addEventListener('click', () => exportComparison(comparisonRows, status));
        status.textContent = '';
      } catch (error) { output.innerHTML = `<p class="rfq-error mb-0">${escapeHtml(error.message)}</p>`; status.textContent = ''; }
    }
  }
  const esc = value => escapeHtml(value ?? '');
  const numeric = value => Number(value) || 0;
  const money = value => value === null || value === undefined || value === '' ? '' : new Intl.NumberFormat('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2}).format(numeric(value));
  const colors = [
    {dark:'315b7d',mid:'c5d6e3',light:'e7eff5'}, {dark:'596b3d',mid:'d2dbc5',light:'edf1e7'},
    {dark:'79523b',mid:'e0cbbd',light:'f4ece6'}, {dark:'674f78',mid:'d5c9df',light:'eeeaf2'},
    {dark:'356e69',mid:'c4d9d6',light:'e6f1ef'}
  ];
  function renderComparison(rows) {
    const groups = new Map();
    rows.forEach(row => {
      const key = `${row.Supplier}|${row.SupplierQuotation || ''}`;
      if (!groups.has(key)) groups.set(key, { supplier: row.Supplier, quotation: row.SupplierQuotation, rows: [], header: row });
      groups.get(key).rows.push(row);
    });
    const suppliers = [...groups.values()];
    const fixed = ['RFQ','Supplier Quotation Item','Material','Material Description','Quotation Quantity','Unit Of Measure'];
    let html = `<div class="rfq-comparison-toolbar"><div class="rfq-comparison-meta"><strong>RFQ ${esc(rows[0].RFQNumber)}</strong><span>${esc(rows[0].RFQDescription)}</span></div><button type="button" class="button-primary rfq-comparison-export" data-export-comparison title="Export to Excel"><svg aria-hidden="true" viewBox="0 0 16 16" width="15" height="15" fill="none"><path d="M3 1.5h6l4 4v9H3zM9 1.5v4h4M5 8h6M5 10.5h6M5 13h4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Export</span></button></div><div class="rfq-comparison-grid-wrap"><table class="rfq-comparison-grid"><thead><tr><th class="comparison-item-group" colspan="${fixed.length}">Item Details</th>${suppliers.map((g,i)=>`<th class="comparison-group-${i%colors.length}" colspan="4">${esc(g.supplier)} · ${esc(g.quotation || 'No quotation')}</th>`).join('')}</tr><tr>${fixed.map(x=>`<th>${x}</th>`).join('')}${suppliers.map((g,i)=>'<th class="comparison-subgroup-'+(i%colors.length)+'">Quoted Unit Rate</th><th class="comparison-subgroup-'+(i%colors.length)+'">Quoted Net Amount</th><th class="comparison-subgroup-'+(i%colors.length)+'">Negotiated Unit Rate</th><th class="comparison-subgroup-'+(i%colors.length)+'">Negotiated Net Amount</th>').join('')}</tr></thead><tbody>`;
    const items = new Map();
    rows.forEach(row => { const key=String(row.SupplierQuotationItem); if(!items.has(key))items.set(key,row); });
    const itemRows=[...items.values()].sort((a,b)=>String(a.SupplierQuotationItem).localeCompare(String(b.SupplierQuotationItem),undefined,{numeric:true}));
    itemRows.forEach((item,index)=>{
      html += `<tr>${index===0?`<td rowspan="${itemRows.length+5}">${esc(rows[0].RFQNumber)}</td>`:''}${[item.SupplierQuotationItem,item.Material,item.MaterialDescription,item.QuotationQuantity,item.QuotationQuantityUnit].map(v=>`<td>${esc(v)}</td>`).join('')}${suppliers.map((g,gi)=>{const r=g.rows.find(x=>String(x.SupplierQuotationItem)===String(item.SupplierQuotationItem));return `<td class="num comparison-cell-${gi%colors.length}">${r?money(r.QuotedRate):''}</td><td class="num comparison-cell-${gi%colors.length}">${r?money(r.QuotedAmount):''}</td><td class="num comparison-cell-${gi%colors.length}">${r?money(r.NegotiatedRate):''}</td><td class="num comparison-cell-${gi%colors.length}">${r?money(r.NegotiatedAmount):''}</td>`}).join('')}</tr>`;
    });
    const charges=[['Freight','QuotedFreight','NegotiatedFreight'],['Insurance','QuotedInsurance','NegotiatedInsurance'],['P&F Charges','QuotedPFCharges','NegotiatedPFCharges'],['Installation /Software Charges','QuotInstallationSoftwareCharge','NegoInstallationSoftwareCharge']];
    charges.forEach(([label,q,n])=>{html+=`<tr class="charge-row"><th class="merged-charge-label" colspan="5">${label}</th>${suppliers.map((g,i)=>`<td class="comparison-cell-${i%colors.length}"></td><td class="num comparison-cell-${i%colors.length}">${money(g.rows[0]?.[q])}</td><td class="comparison-cell-${i%colors.length}"></td><td class="num comparison-cell-${i%colors.length}">${money(g.rows[0]?.[n])}</td>`).join('')}</tr>`});
    html += `<tr class="total-row"><th class="merged-charge-label" colspan="5">Total Price in INR</th>${suppliers.map((g,i)=>{const q=g.rows.reduce((s,r)=>s+numeric(r.QuotedAmount),0)+charges.reduce((s,c)=>s+numeric(g.rows[0]?.[c[1]]),0);const n=g.rows.reduce((s,r)=>s+numeric(r.NegotiatedAmount),0)+charges.reduce((s,c)=>s+numeric(g.rows[0]?.[c[2]]),0);return `<td class="comparison-cell-${i%colors.length}"></td><td class="num comparison-cell-${i%colors.length}">${money(q)}</td><td class="comparison-cell-${i%colors.length}"></td><td class="num comparison-cell-${i%colors.length}">${money(n)}</td>`}).join('')}</tr></tbody></table></div>`;
    return html;
  }
  async function exportComparison(rows, status) {
    if (!window.ExcelJS) { status.textContent = 'Excel export is unavailable.'; return; }
    const groups = new Map();
    rows.forEach(row => { const key=`${row.Supplier}|${row.SupplierQuotation||''}`; if(!groups.has(key)) groups.set(key,{supplier:row.Supplier,quotation:row.SupplierQuotation,rows:[]});groups.get(key).rows.push(row); });
    const suppliers=[...groups.values()], charges=[['Freight','QuotedFreight','NegotiatedFreight'],['Insurance','QuotedInsurance','NegotiatedInsurance'],['P&F Charges','QuotedPFCharges','NegotiatedPFCharges'],['Installation /Software Charges','QuotInstallationSoftwareCharge','NegoInstallationSoftwareCharge']];
    const wb=new ExcelJS.Workbook(), ws=wb.addWorksheet('Quotation Comparison'); ws.views=[{state:'frozen',xSplit:6,ySplit:2}];
    const fixed=['RFQ','Supplier Quotation Item','Material','Material Description','Quotation Quantity','Unit Of Measure'];
    ws.addRow([...fixed,...suppliers.flatMap(()=>['Quoted Unit Rate','Quoted Net Amount','Negotiated Unit Rate','Negotiated Net Amount'])]);
    const groupRow=ws.insertRow(1,['Item Details',...Array(5).fill(null),...suppliers.flatMap(g=>[`${g.supplier} · ${g.quotation||'No quotation'}`,null,null,null])]);
    ws.mergeCells(1,1,1,6);
    suppliers.forEach((g,i)=>ws.mergeCells(1,7+i*4,1,10+i*4));
    const items=new Map(); rows.forEach(r=>{if(!items.has(String(r.SupplierQuotationItem)))items.set(String(r.SupplierQuotationItem),r)});
    const itemRows=[...items.values()].sort((a,b)=>String(a.SupplierQuotationItem).localeCompare(String(b.SupplierQuotationItem),undefined,{numeric:true}));
    itemRows.forEach((item,index)=>ws.addRow([index===0?rows[0].RFQNumber:'',item.SupplierQuotationItem,item.Material,item.MaterialDescription,item.QuotationQuantity,item.QuotationQuantityUnit,...suppliers.flatMap(g=>{const r=g.rows.find(x=>String(x.SupplierQuotationItem)===String(item.SupplierQuotationItem));return r?[numeric(r.QuotedRate),numeric(r.QuotedAmount),numeric(r.NegotiatedRate),numeric(r.NegotiatedAmount)]:['','','','']})]));
    charges.forEach(([label,q,n])=>ws.addRow([null,label,null,null,null,null,...suppliers.flatMap(g=>['',numeric(g.rows[0]?.[q]),'',numeric(g.rows[0]?.[n])])]));
    const totalRow=ws.addRow([null,'Total Price in INR',null,null,null,null,...suppliers.flatMap(g=>[ '',g.rows.reduce((s,r)=>s+numeric(r.QuotedAmount),0)+charges.reduce((s,c)=>s+numeric(g.rows[0]?.[c[1]]),0),'',g.rows.reduce((s,r)=>s+numeric(r.NegotiatedAmount),0)+charges.reduce((s,c)=>s+numeric(g.rows[0]?.[c[2]]),0)])]);
    const last=ws.rowCount; ws.mergeCells(3,1,last,1); for(let r=3+itemRows.length;r<=last;r++)ws.mergeCells(r,2,r,6);
    for(let c=1;c<=6;c++)ws.getColumn(c).width=[15,21,18,38,18,18][c-1];
    for(let c=7;c<=ws.columnCount;c++)ws.getColumn(c).width=20;
    ws.getRow(1).height=28;ws.getRow(2).height=42;
    ws.eachRow((row,rn)=>row.eachCell({includeEmpty:true},(cell,cn)=>{cell.alignment={vertical:'middle',wrapText:true,horizontal:cn>=7&&rn>=3?'right':'left'};cell.border={top:{style:'thin',color:{argb:'FFD5DDE5'}},left:{style:'thin',color:{argb:'FFD5DDE5'}},bottom:{style:'thin',color:{argb:'FFD5DDE5'}},right:{style:'thin',color:{argb:'FFD5DDE5'}}};if(rn===1){cell.font={bold:true,color:{argb:'FF123C61'}};cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFE9ECEF'}}}else if(rn===2){cell.font={bold:true,color:{argb:'FF123C61'}};cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:cn<=6?'FFE9ECEF':`FF${colors[Math.floor((cn-7)/4)%colors.length].mid}`}}}else if(cn>=7){cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:`FF${colors[Math.floor((cn-7)/4)%colors.length].light}`}}}}));
    charges.forEach((_,i)=>{const row=ws.getRow(3+itemRows.length+i);row.getCell(2).font={bold:true};});
    totalRow.eachCell({includeEmpty:true},cell=>{cell.font={bold:true};cell.border={...cell.border,top:{style:'medium',color:{argb:'FF16466E'}}};});
    for(let r=3;r<=last;r++)for(let c=7;c<=ws.columnCount;c++)ws.getCell(r,c).numFmt='#,##0.00';
    const buffer=await wb.xlsx.writeBuffer(),blob=new Blob([buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`Quotation_Comparison_${rows[0].RFQNumber}.xlsx`;a.click();URL.revokeObjectURL(url);
  }
  function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char])); }
  window.QuotationComparison = { render };
})();
