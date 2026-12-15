window.Portal = (()=>{
 const $=(s,r=document)=>r.querySelector(s);
 function iconTile(item,targetModule=''){return `<div class="col d-flex"><button class="app-tile card h-100 w-100" type="button" data-feature="${escapeHtml(item[1])}" data-description="${escapeHtml(item[2])}"${targetModule?` data-module-target="${escapeHtml(targetModule)}"`:''}><span class="tile-icon" aria-hidden="true">${item[0]}</span><span class="tile-copy"><strong>${escapeHtml(item[1])}</strong><span>${escapeHtml(item[2])}</span></span><span class="tile-arrow" aria-hidden="true">›</span></button></div>`}
 function escapeHtml(value){return String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
 function showModal(title,description){const root=$('#dialog-root');root.innerHTML=`<div class="modal fade" tabindex="-1" aria-labelledby="tile-modal-title" aria-hidden="true"><div class="modal-dialog modal-dialog-centered"><div class="modal-content"><div class="modal-header"><h2 class="modal-title fs-5" id="tile-modal-title">${escapeHtml(title)}</h2><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div><div class="modal-body"><p>${escapeHtml(description)}</p><p class="mb-0">This workspace tile is ready for its SAP S/4HANA OData workflow to be connected.</p></div><div class="modal-footer"><button type="button" class="button-secondary" data-bs-dismiss="modal">Close</button><button type="button" class="button-primary" data-bs-dismiss="modal">Open application</button></div></div></div></div>`;const modalElement=root.firstElementChild;const trigger=document.activeElement;modalElement.addEventListener('hidden.bs.modal',()=>{root.replaceChildren();if(trigger?.isConnected)trigger.focus()},{once:true});bootstrap.Modal.getOrCreateInstance(modalElement).show()}
 function bindTiles(container){container.querySelectorAll('[data-feature]').forEach(tile=>tile.addEventListener('click',()=>{if(tile.dataset.moduleTarget){container.dispatchEvent(new CustomEvent('portal:module',{bubbles:true,detail:{id:tile.dataset.moduleTarget}}));return}container.dispatchEvent(new CustomEvent('portal:feature',{bubbles:true,detail:{title:tile.dataset.feature,description:tile.dataset.description}}))}))}
 const dirtyForms=new Set();
 document.addEventListener('input',event=>{if(event.target.matches?.('[data-display-only-attachment]'))return;const form=event.target.closest?.('form[data-warn-unsaved]');if(form)dirtyForms.add(form)},true);
 document.addEventListener('change',event=>{if(event.target.matches?.('[data-display-only-attachment]'))return;const form=event.target.closest?.('form[data-warn-unsaved]');if(form)dirtyForms.add(form)},true);
 window.addEventListener('beforeunload',event=>{for(const form of dirtyForms)if(form.isConnected)return (event.preventDefault(),event.returnValue='')});
 function markFormClean(form){dirtyForms.delete(form)}
 async function odata(entity,{method='GET',query='',body,headers={}}={}){const supplierToken=new URLSearchParams(location.search).get('token');const requestHeaders={Accept:'application/json',...(supplierToken?{'X-Supplier-Access-Token':supplierToken}:{}),...headers};const options={method,headers:requestHeaders};if(body!==undefined){options.headers['Content-Type']='application/json';options.body=JSON.stringify(body)}const response=await fetch(`/api/odata/${encodeURIComponent(entity)}${query}`,options);const text=await response.text();let result=null;if(text){try{result=JSON.parse(text)}catch{result=text}}if(!response.ok){const message=result?.error?.message?.value||result?.error?.message||(typeof result?.error==='string'?result.error:'')||result?.message||`OData request failed (${response.status})`;throw new Error(message)}return result}
 async function rfqOdata(entity,{query=''}={}){const token=new URLSearchParams(location.search).get('token');const response=await fetch(`/api/rfq/odata/${encodeURIComponent(entity)}${query}`,{headers:{Accept:'application/json',...(token?{'X-Supplier-Access-Token':token}:{})}});const text=await response.text();let result=null;if(text){try{result=JSON.parse(text)}catch{result=text}}if(!response.ok){const message=result?.error?.message?.value||result?.error?.message||(typeof result?.error==='string'?result.error:'')||result?.message||`RFQ OData request failed (${response.status})`;throw new Error(message)}return result}
 async function rfqSupplierList({query=''}={}){const token=new URLSearchParams(location.search).get('token');const response=await fetch(`/api/rfq/supplier${query}`,{headers:{Accept:'application/json',...(token?{'X-Supplier-Access-Token':token}:{})}});const text=await response.text();let result=null;if(text){try{result=JSON.parse(text)}catch{result=text}}if(!response.ok){const message=result?.error?.message?.value||result?.error?.message||(typeof result?.error==='string'?result.error:'')||result?.message||`Supplier RFQ request failed (${response.status})`;throw new Error(message)}return result}
 let actionDialogQueue = Promise.resolve();
 function showActionResult(title, message, { details = [], button = 'Close' } = {}) {
  const show = () => new Promise(resolve => {
   const root = $('#dialog-root');
   const trigger = document.activeElement;
   const content = `<div class="modal-content">
    <div class="modal-header">
     <h2 class="modal-title fs-5" id="action-result-title">${escapeHtml(title)}</h2>
     <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
    </div>
    <div class="modal-body">
     <p class="${details.length ? '' : 'mb-0'}">${escapeHtml(message)}</p>
     ${details.length ? `<ul class="mb-0">${details.map(detail => `<li>${escapeHtml(detail)}</li>`).join('')}</ul>` : ''}
    </div>
    <div class="modal-footer">
     <button type="button" class="button-primary" data-bs-dismiss="modal">${escapeHtml(button)}</button>
    </div>
   </div>`;
   let dismissed = false;
   const remove = element => {
    if (dismissed) return;
    dismissed = true;
    element.remove();
    if (trigger?.isConnected) trigger.focus();
    resolve();
   };
   if (window.bootstrap?.Modal) {
    root.innerHTML = `<div class="modal fade quotation-result-modal" tabindex="-1" aria-labelledby="action-result-title" aria-hidden="true">
     <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable">${content}</div>
    </div>`;
    const element = root.firstElementChild;
    const modal = window.bootstrap.Modal.getOrCreateInstance(element);
    element.addEventListener('hidden.bs.modal', () => { modal.dispose(); remove(element); }, { once: true });
    modal.show();
   } else {
    const dialog = document.createElement('dialog');
    dialog.className = 'card quotation-result-modal';
    dialog.setAttribute('aria-labelledby', 'action-result-title');
    dialog.innerHTML = content;
    dialog.addEventListener('close', () => remove(dialog), { once: true });
    dialog.querySelectorAll('button').forEach(control => control.addEventListener('click', () => {
     dialog.close();
     remove(dialog);
    }));
    root.replaceChildren(dialog);
    dialog.showModal();
   }
  });
  const result = actionDialogQueue.then(show);
  actionDialogQueue = result.catch(() => {});
  return result;
 }
 function setPageBack(action = null, label = 'Back') {
  const button = $('#page-back');
  button.onclick = action;
  button.hidden = !action;
  button.setAttribute('aria-label', label);
  button.title = label;
 }
 return{$,escapeHtml,iconTile,bindTiles,odata,rfqOdata,rfqSupplierList,showModal,showActionResult,markFormClean,setPageBack};
})();
