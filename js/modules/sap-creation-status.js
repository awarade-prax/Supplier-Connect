(() => {
  const set='YY1_SAPCREATION_SUPPLIER_ONBOA';
  const esc=Portal.escapeHtml;
  const unwrap=data=>data?.d||data;
  const rows=data=>{const value=unwrap(data);return Array.isArray(value?.results)?value.results:Array.isArray(value)?value:(value?[value]:[])};

  async function renderList(content,back){
    Portal.$('#page-title').textContent='SAP Creation Status';
    Portal.$('#page-subtitle').textContent='Suppliers created as SAP Business Partners';
    Portal.$('#view-label').textContent='SAP SUPPLIER CREATION';
    content.innerHTML=`<div class="approval-toolbar"><button type="button" class="button-secondary" data-sap-back>‹ &nbsp;Return to Supplier Registration</button><button type="button" class="button-secondary" data-sap-refresh>Refresh</button></div><section class="card sap-creation-list-card"><form class="sap-creation-filters approval-filter-form" data-sap-filters><label class="approval-filter"><span>Supplier</span><input class="form-control" type="search" name="supplier" placeholder="Supplier name"></label><label class="approval-filter"><span>Onboarding ID</span><input class="form-control" type="search" name="onboardingId" placeholder="Onboarding ID"></label><label class="approval-filter"><span>Business Partner</span><input class="form-control" type="search" name="businessPartner" placeholder="Business Partner"></label><label class="approval-filter"><span>Supplier Number</span><input class="form-control" type="search" name="supplierNumber" placeholder="Supplier number"></label><label class="approval-filter"><span>Creation Status</span><input class="form-control" type="search" name="creationStatus" placeholder="Creation status"></label><label class="approval-filter"><span>Message</span><input class="form-control" type="search" name="message" placeholder="Message"></label><div class="approval-filter-actions"><button type="submit" class="button-primary">Go</button><button type="reset" class="button-secondary">Clear</button></div></form><div class="approval-message" role="status" aria-live="polite">Loading SAP creation records…</div><div class="rfq-table-wrap approval-table-wrap" tabindex="0" role="region" aria-label="SAP supplier creation records"><table class="table rfq-table rfq-list-table approval-table sap-creation-table"><thead><tr><th>Supplier</th><th>Onboarding ID</th><th>Business Partner</th><th>Supplier Number</th><th>Creation Status</th><th>Message</th><th></th></tr></thead><tbody data-sap-rows></tbody></table></div><div class="approval-pagination"><button type="button" class="button-secondary" data-sap-prev disabled>Previous</button><span data-sap-page>Page 1</span><button type="button" class="button-secondary" data-sap-next disabled>Next</button></div></section>`;
    content.querySelector('[data-sap-back]').addEventListener('click',back);
    content.querySelector('[data-sap-refresh]').addEventListener('click',()=>load(currentQuery,true));
    const filterForm=content.querySelector('[data-sap-filters]');
    filterForm.addEventListener('submit',event=>{event.preventDefault();search()});
    filterForm.addEventListener('reset',()=>setTimeout(search,0));
    content.querySelector('[data-sap-prev]').addEventListener('click',()=>{if(!history.length)return;currentQuery=history.pop();page=Math.max(1,page-1);load(currentQuery,false)});
    content.querySelector('[data-sap-next]').addEventListener('click',()=>{if(!nextQuery)return;history.push(currentQuery);currentQuery=nextQuery;page++;load(currentQuery,false)});
    let currentQuery='?$top=50&$orderby=SupplierID%20desc',nextQuery='',page=1,sequence=0,supplierNameFilter='';const history=[];
    async function search(){const fields=new FormData(filterForm);supplierNameFilter=String(fields.get('supplier')||'').trim().toLocaleLowerCase();const clauses=[];for(const [key,property] of [['onboardingId','SupplierID'],['businessPartner','BPNumber'],['supplierNumber','SupplierNumber'],['creationStatus','PostingStatus_Text'],['message','ErrorMessage']]){const term=String(fields.get(key)||'').trim().replace(/'/g,"''");if(term)clauses.push(`substringof('${term}',${property})`)}if(supplierNameFilter){try{const term=supplierNameFilter.replace(/'/g,"''");const parents=await Portal.odata('YY1_SUPPLIER_ONBOARDING',{query:`?$select=ID&$filter=${encodeURIComponent(`substringof('${term}',SupplierName)`)}&$top=500`});const ids=rows(parents).map(parent=>String(parent.ID||'').replace(/'/g,"''")).filter(Boolean);clauses.push(ids.length?`(${ids.map(id=>`SupplierID eq '${id}'`).join(' or ')})`:`SupplierID eq '__no_supplier_match__'`)}catch(error){content.querySelector('.approval-message').textContent=`Could not search suppliers: ${error.message}`;return}}history.length=0;page=1;const filter=clauses.length?`&$filter=${encodeURIComponent(clauses.join(' and '))}`:'';currentQuery=`?$top=50&$orderby=SupplierID%20desc${filter}`;load(currentQuery,false)}
    async function load(query,reset=false){if(reset){history.length=0;page=1;currentQuery=query}const id=++sequence;const message=content.querySelector('.approval-message');message.textContent='Loading SAP creation records…';content.querySelector('[data-sap-next]').disabled=true;try{const data=await Portal.odata(set,{query});if(id!==sequence||!content.querySelector('.sap-creation-list-card'))return;const list=rows(data);const parentNames=await loadSupplierNames(list);if(id!==sequence||!content.querySelector('.sap-creation-list-card'))return;const tbody=content.querySelector('[data-sap-rows]');tbody.innerHTML=list.map(item=>{const error=item.ErrorMessage||'';const status=error?'Needs Attention':item.BPNumber?'Created in SAP':'Pending';const parent=parentNames.get(String(item.SupplierID))||{};const retry=error&&item.SAP_PARENT_UUID&&['8','11'].includes(parent.status)?`<button type="button" class="button-secondary sap-creation-retry" data-retry-uuid="${esc(item.SAP_PARENT_UUID)}">Retry</button>`:'';return `<tr><td>${esc(parent.name||'—')}</td><td>${esc(item.SupplierID||'—')}</td><td>${esc(item.BPNumber||'—')}</td><td>${esc(item.SupplierNumber||'—')}</td><td><span class="sap-creation-status ${error?'is-error':item.BPNumber?'is-created':'is-pending'}">${esc(item.PostingStatus_Text||status)}</span></td><td class="sap-creation-message">${esc(error||'—')}</td><td>${retry}</td></tr>`}).join('');tbody.querySelectorAll('[data-retry-uuid]').forEach(button=>button.addEventListener('click',()=>retry(button)));message.textContent=list.length?`Showing ${list.length} SAP creation record${list.length===1?'':'s'} on this page.`:'No SAP creation records found.';const link=unwrap(data)?.__next||data?.__next||'';nextQuery='';if(link){const parsed=new URL(link,location.origin);const params=new URLSearchParams();for(const key of ['$skiptoken','$skip','$filter','$orderby'])if(parsed.searchParams.has(key))params.set(key,parsed.searchParams.get(key));params.set('$top','50');nextQuery=`?${params.toString()}`}content.querySelector('[data-sap-next]').disabled=!nextQuery;content.querySelector('[data-sap-prev]').disabled=!history.length;content.querySelector('[data-sap-page]').textContent=`Page ${page}`}catch(error){if(id!==sequence)return;message.textContent=`Could not load SAP creation records: ${error.message}`;content.querySelector('[data-sap-rows]').replaceChildren()}}
    async function retry(button) {
      button.disabled = true;
      const message = content.querySelector('.approval-message');
      message.textContent = 'Retrying SAP supplier creation?';
      try {
        const response = await fetch('/api/sap/supplier-create/retry', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ uuid: button.dataset.retryUuid })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || `SAP retry failed (${response.status}).`);
        await Portal.showActionResult(result.creationError ? 'SAP supplier creation failed' : 'SAP supplier created',
          result.creationError || 'The supplier was created successfully in SAP.');
        if (button.isConnected) await load(currentQuery, false);
      } catch (error) {
        message.textContent = error.message;
        await Portal.showActionResult('SAP supplier creation failed', error.message);
      } finally {
        button.disabled = false;
      }
    }
    await load(currentQuery,false);
  }

  async function loadSupplierNames(records){
    const ids=[...new Set(records.map(item=>String(item.SupplierID||'')).filter(Boolean))];if(!ids.length)return new Map();
    const filter=ids.map(id=>`ID eq '${id.replace(/'/g,"''")}'`).join(' or ');
    try{const data=await Portal.odata('YY1_SUPPLIER_ONBOARDING',{query:`?$filter=${encodeURIComponent(filter)}&$top=50`});return new Map(rows(data).map(item=>[String(item.ID),{name:item.SupplierName||'—',status:String(item.Status||'')}]))}catch{return new Map()}
  }
  window.SapCreationStatus={renderList};
})();
