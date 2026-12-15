'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');

test('PO display schemas cover the scalar fields of all six service entities', () => {
  const metadata = fs.readFileSync(path.join(__dirname, '..', 'docs', 'odata', 'Z_OPENPO_SUPP_PORTAL.xml'), 'utf8');
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'open-po-schema.js'), 'utf8'), { window });
  let count = 0;
  for (const match of metadata.matchAll(/<EntitySet\b[^>]*Name="([^"]+)"[^>]*EntityType="([^"]+)"/g)) {
    const name = match[1], type = match[2].split('.').pop();
    const entity = metadata.match(new RegExp(`<EntityType Name="${type}"[\\s\\S]*?</EntityType>`))[0];
    const fields = Array.from(entity.matchAll(/<Property\b[^>]*Name="([^"]+)"[^>]*Type="([^"]+)"/g), ([, field, type]) => [field, type]);
    const displaySchema = window.OPEN_PO_SCHEMA[name.replace(/^AllPO/, 'OpenPO')];
    assert.deepEqual(Array.from(displaySchema, ({ name, type }) => [name, type]), fields);
    count += fields.length;
  }
  assert.equal(count, 187);
  assert.equal(Object.keys(window.OPEN_PO_SCHEMA).length, 4);
});

test('OData forwarding, email workflows, and quotation draft/submission', { timeout: 15000 }, async t => {
  const uuid = '11111111-1111-1111-1111-111111111111';
  const token = 'a'.repeat(64);
  const parent = { SAP_UUID: uuid, Status: '1', AccessToken: token, SupplierEmail: 'supplier@example.test' };
  const writes = [];
  const quotationItems = [];
  let quotationSaves = 0;
  let quotationPatches = 0;
  let quotationHeader;
  const invitationUuid = '22222222-2222-2222-2222-222222222222';
  let invitationHeader;
  const invitationItems = [];
  const fallbackEmail = 'a.warade@praxisinfosolutions.com';
  let failEmailDetails = false;
  const metadata = fs.readFileSync(path.join(__dirname, '..', 'docs', 'odata', 'YY1_RFQ_PORTAL_CDS.metadata.xml'), 'utf8');
  const importXml = metadata.match(/<FunctionImport Name="YY1_RFQ_PORTALSap_upsert"[\s\S]*?<\/FunctionImport>/)[0];
  const parameterNames = [...importXml.matchAll(/<Parameter Name="([^"]+)"/g)].map(match => match[1]);
  const upstream = http.createServer(async (req, res) => {
    assert.equal(req.headers.authorization, `Basic ${Buffer.from('test-user:test-password').toString('base64')}`);
    res.setHeader('Content-Type', 'application/json');
    if (req.headers['x-csrf-token'] === 'Fetch') {
      assert.equal(new URL(req.url, 'http://localhost').searchParams.get('$top'), '1');
      res.setHeader('X-CSRF-Token', 'test-csrf');
      res.setHeader('Set-Cookie', ['SAP_SESSIONID=test-session; Path=/; HttpOnly', 'sap-usercontext=sap-client=100; Path=/']);
      return res.end(JSON.stringify({ d: { results: [] } }));
    }
    const requestUrl = new URL(req.url, 'http://localhost');
    if (/^\/sap\/(OpenPO|AllPO)/.test(requestUrl.pathname)) {
      const entity = requestUrl.pathname.split('/').pop();
      const filter = requestUrl.searchParams.get('$filter') || '';
      if (entity === 'OpenPOHeader' && filter.includes('Supplier eq')) {
        const owned = filter === "PurchaseOrder eq '4500000001' and Supplier eq '1001'";
        return res.end(JSON.stringify({ value: owned ? [{ PurchaseOrder: '4500000001', Supplier: '1001' }] : [] }));
      }
      if (entity.endsWith('Sum') && filter) assert.equal(filter, "PurchaseOrder eq '4500000001'");
      const payload = { value: [{ PurchaseOrder: '4500000001', PurchaseOrderItem: '00010' }], '@odata.count': 2 };
      if (!requestUrl.searchParams.has('$skip')) payload['@odata.nextLink'] = `${root}/${entity}?$skip=1&$top=1`;
      return res.end(JSON.stringify(payload));
    }
    if (req.method === 'POST' && requestUrl.pathname === '/sap/YY1_RFQ_PORTALSap_upsert') {
      // Reproduce the live Gateway behavior that the previous mock missed.
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: { message: { value: 'Invalid key predicate' } } }));
    }
    if (requestUrl.pathname === '/sap/YY1_RFQ_PORTAL' || /^\/sap\/YY1_RFQ_PORTAL\(guid'[^']+'\)$/.test(requestUrl.pathname)) {
      if (req.method === 'GET') {
        const requestedNumbers = [...(requestUrl.searchParams.get('$filter') || '').matchAll(/RFQNumber eq '((?:[^']|'')+)'/g)]
          .map(match => match[1].replace(/''/g, "'"));
        const found = [invitationHeader, quotationHeader].filter(header => header && requestedNumbers.includes(header.RFQNumber));
        return res.end(JSON.stringify({ d: { results: found } }));
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks));
      if (req.method === 'PATCH' && Object.hasOwn(payload, 'Addtionalspecification')) {
        assert.equal(requestUrl.pathname, `/sap/YY1_RFQ_PORTAL(guid'${invitationUuid}')`);
        assert.deepEqual(Object.keys(payload), ['Addtionalspecification']);
        Object.assign(invitationHeader, payload);
        res.statusCode = 204;
        return res.end();
      }
      if (!('Status' in payload)) {
        assert.equal(req.method, 'POST');
        assert.equal(payload.Supplier, undefined);
        assert.deepEqual(payload, {
          RFQNumber: '7000000001', RFQdueDate: '/Date(1798675200000)/', Currency: 'INR'
        });
        assert.equal(invitationHeader, undefined, 'invitation requests share the same CBO header');
        invitationHeader = { ...payload, SAP_UUID: invitationUuid };
        res.statusCode = 201;
        return res.end(JSON.stringify({ d: invitationHeader }));
      }
      assert.deepEqual(Object.keys(payload).sort(), [...parameterNames].sort());
      if (payload.RFQNumber === invitationHeader?.RFQNumber) {
        assert.equal(req.method, 'PATCH');
        assert.equal(requestUrl.pathname, `/sap/YY1_RFQ_PORTAL(guid'${invitationUuid}')`);
        assert.equal(payload.InvitationID, invitationItems.find(item => item.Supplier === 'no-link').SAP_UUID);
        Object.assign(invitationHeader, payload);
        res.statusCode = 204;
        return res.end();
      }
      assert.equal(payload.InvitationID, uuid);
      assert.equal(payload.Supplier, undefined);
      assert.equal(payload.QuotationValidTill, null);
      assert.equal(payload.PaymentTerms, '');
      assert.equal(payload.RFQdueDate, '/Date(1798675200000)/');
      assert.equal(payload.HeaderRemarks, "Supplier's quotation");
      assert.equal(req.headers['x-csrf-token'], 'test-csrf');
      assert.match(req.headers.cookie, /SAP_SESSIONID=test-session/);
      if (quotationHeader) {
        assert.equal(req.method, 'PATCH');
        assert.equal(requestUrl.pathname, `/sap/YY1_RFQ_PORTAL(guid'${uuid}')`);
        assert.equal(req.headers['if-match'], 'W/"header-etag"');
      } else assert.equal(req.method, 'POST');
      const updating = Boolean(quotationHeader);
      quotationHeader = { ...payload, SAP_UUID: uuid, __metadata: { etag: 'W/"header-etag"' } };
      quotationSaves++;
      res.statusCode = updating ? 204 : 201;
      return res.end(updating ? undefined : JSON.stringify({ d: quotationHeader }));
    }
    if (requestUrl.pathname.endsWith('/to_ItemNode') || requestUrl.pathname.startsWith('/sap/YY1_ITEMNODE_RFQ_PORTAL(')) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const data = JSON.parse(Buffer.concat(chunks));
      if (req.method === 'POST') {
        assert.equal(requestUrl.pathname, `/sap/YY1_RFQ_PORTAL(guid'${invitationUuid}')/to_ItemNode`);
        assert.equal(data.RFQNumber, '7000000001');
        assert.equal(data.EmailSent, 'No');
        assert.equal('RFQItem' in data, false);
        const item = { ...data, SAP_PARENT_UUID: invitationUuid,
          SAP_UUID: `33333333-3333-3333-3333-33333333333${invitationItems.length}` };
        invitationItems.push(item);
        res.statusCode = 201;
        return res.end(JSON.stringify({ d: item }));
      }

      const item = invitationItems.find(row => requestUrl.pathname.includes(row.SAP_UUID));
      assert.ok(item);
      if ('EmailSent' in data) {
        assert.equal(data.EmailSent, 'Yes');
        assert.match(data.LastEmailSentOnDate, /^\/Date\(\d+\)\/$/);
        assert.match(data.LastEmailSentatTime, /^PT\d{2}H\d{2}M\d{2}S$/);
        if (failEmailDetails) {
          res.statusCode = 500;
          return res.end(JSON.stringify({ error: { message: { value: 'Mock tracking failure' } } }));
        }
      }
      Object.assign(item, data);
      res.statusCode = 204;
      return res.end();
    }
    if (req.method === 'GET') {
      res.setHeader('ETag', 'W/"test-etag"');
      const filter = requestUrl.searchParams.get('$filter') || '';
      const select = requestUrl.searchParams.get('$select') || '';
      if (select.startsWith('SAP_PARENT_UUID,') && requestUrl.pathname.includes('APPROVAL_SUPPLI')) {
        assert.equal(filter, `SAP_PARENT_UUID eq guid'${uuid}'`);
        const comment = requestUrl.pathname.includes('PURCHASE') ? 'PurchaseApprComment' : 'FinanceApprComment';
        return res.end(JSON.stringify({ d: { results: [
          { SAP_PARENT_UUID: uuid, ActionID: '1', Status: '02', [comment]: 'Approved for onboarding' },
          { SAP_PARENT_UUID: invitationUuid, ActionID: '2', Status: '03', [comment]: 'Different supplier' }
        ] } }));
      }
      if (select.startsWith('SAP_PARENT_UUID,BPNumber') && requestUrl.pathname === '/sap/YY1_SAPCREATION_SUPPLIER_ONBOA') {
        assert.equal(filter, `SAP_PARENT_UUID eq guid'${uuid}'`);
        return res.end(JSON.stringify({ d: { results: [
          { SAP_PARENT_UUID: uuid, BPNumber: '1001', SupplierNumber: '00001001', PostingStatus_Text: 'Posted' },
          { SAP_PARENT_UUID: invitationUuid, SupplierNumber: '00009999' }
        ] } }));
      }
      if (requestUrl.pathname === '/sap/YY1_ITEMNODE_RFQ_PORTAL') {
        const supplier = filter.match(/Supplier eq '([^']+)'/)?.[1];
        const accessToken = filter.match(/AccessToken eq '([^']+)'/)?.[1];
        const results = invitationItems.filter(item =>
          (!filter.includes('SAP_PARENT_UUID') || filter.includes(item.SAP_PARENT_UUID)) &&
          ((!supplier && !accessToken) || item.Supplier === supplier || item.AccessToken === accessToken) &&
          (!filter.includes('EmailSent eq') || item.EmailSent === 'Yes'));
        return res.end(JSON.stringify({ d: { results } }));
      }
      if (requestUrl.pathname === '/sap/RFQ_Bidder') {
        const supplier = filter.match(/Supplier eq '([^']+)'/)?.[1];
        const rfqNumber = filter.match(/RequestForQuotation eq '([^']+)'/)?.[1];
        const results = ['1001', 'no-link', 'retry'].includes(supplier)
          ? [{ Supplier: supplier, SupplierName: `Bidder ${supplier}`, RequestForQuotation: rfqNumber || '7000000001' }] : [];
        return res.end(JSON.stringify({ d: { results } }));
      }
      if (requestUrl.pathname === '/sap/RFQ_Header') {
        const rfqNumber = filter.match(/RequestForQuotation eq '([^']+)'/)?.[1];
        return res.end(JSON.stringify({ d: { results: [{
          RequestForQuotation: rfqNumber, DocumentCurrency: 'INR', QuotationDeadline: '/Date(1798675200000)/'
        }] } }));
      }
      if (requestUrl.pathname === '/sap/RFQ_Item') return res.end(JSON.stringify({ d: { results: [{ RequestForQuotationItem: '00010', RequestedQuantity: '5.000', DeliveryDate: '/Date(1797724800000)/' }] } }));
      if (req.url.startsWith('/sap/YY1_SAPCREATION_SUPPLIER_ONBOA')) {
        if (/'(?:no-link|retry)'/.test(filter)) return res.end(JSON.stringify({ d: { results: [] } }));
        return res.end(JSON.stringify({ d: { results: [{ BPNumber: '1001', SAP_PARENT_UUID: uuid }] } }));
      }
      if (decodeURIComponent(req.url).includes("Supplier eq 'missing'")) return res.end(JSON.stringify({ d: { results: [] } }));
      return res.end(JSON.stringify({ d: { results: [{ ...parent, DocumentCurrency: 'INR', QuotationDeadline: '/Date(1798675200000)/' }] } }));
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    writes.push({ method: req.method, url: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(chunks)) });
    res.statusCode = req.method === 'POST' ? 201 : 204;
    res.setHeader('ETag', 'W/"updated"');
    res.end(req.method === 'POST' ? JSON.stringify({ d: parent }) : undefined);
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => { upstream.closeAllConnections(); upstream.close(); });

  const root = `http://127.0.0.1:${upstream.address().port}/sap`;
  const child = spawn(process.execPath, ['--require', path.join(__dirname, 'fixtures', 'mail.cjs'), 'server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: '0', SAP_USERNAME: 'test-user', SAP_PASSWORD: 'test-password',
      SMTP_HOST: 'smtp.test.local', SMTP_PORT: '587', SMTP_USER: 'test-user', SMTP_PASSWORD: 'test-password',
      SAP_ODATA_SERVICE_ROOT: root, SAP_RFQ_ODATA_SERVICE_ROOT: root,
      SAP_OPEN_PO_ODATA_SERVICE_ROOT: root,
      SAP_RFQ_PORTAL_ODATA_SERVICE_ROOT: root, SAP_BP_ODATA_SERVICE_ROOT: root },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(() => child.kill());
  // Discover the automatically allocated port without reserving a fixed test port.
  let output = '';
  const ready = new Promise((resolve, reject) => {
    child.stdout.on('data', data => { output += data; const match = output.match(/listening on port (\d+)/); if (match) resolve(Number(match[1])); });
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Test server exited: ${code}`)));
  });
  const port = await ready;
  const base = `http://127.0.0.1:${port}`;
  await t.test('Supplier status endpoints return only invitation-scoped approval and creation logs', async () => {
    const headers = { 'X-Supplier-Access-Token': token };
    const trackingUrl = base + '/api/supplier/onboarding-status';
    assert.equal((await fetch(trackingUrl)).status, 401);
    assert.equal((await fetch(trackingUrl, { headers: { 'X-Supplier-Access-Token': 'b'.repeat(64) } })).status, 401);
    const response = await fetch(trackingUrl, { headers });
    assert.equal(response.status, 200);
    const tracking = await response.json();
    assert.equal(tracking.onboarding.Status, '1');
    assert.equal(tracking.onboarding.AccessToken, undefined);
    assert.deepEqual(tracking.purchase, [{ ActionID: '1', Status: '02', PurchaseApprComment: 'Approved for onboarding' }]);
    assert.deepEqual(tracking.finance, [{ ActionID: '1', Status: '02', FinanceApprComment: 'Approved for onboarding' }]);
    const creation = await fetch(base + '/api/supplier/sap-creation-status', { headers });
    assert.equal(creation.status, 200);
    assert.deepEqual((await creation.json()).creation, [{ BPNumber: '1001', SupplierNumber: '00001001', PostingStatus_Text: 'Posted' }]);
  });
  await t.test('Supplier PO summaries verify ownership without sending Supplier to summary entities', async () => {
    const headers = { 'X-Supplier-Access-Token': token, 'X-PO-Inbox-Access': 'true' };
    for (const entity of ['OpenPOItemHistorySum', 'OpenPOItemScheduleSum']) {
      const url = base + '/api/open-po/' + entity;
      const filter = order => '?$filter=' + encodeURIComponent(`PurchaseOrder eq '${order}'`);
      const result = await fetch(url + filter('4500000001'), { headers });
      assert.equal(result.status, 200);
      const page = await result.json();
      const next = await fetch(base + page['@odata.nextLink'], { headers });
      assert.equal(next.status, 200);
      assert.equal((await fetch(url + filter('4500000002'), { headers })).status, 403);
      assert.equal((await fetch(url, { headers })).status, 400);
      assert.equal((await fetch(url + filter('4500000001') + encodeURIComponent(" or PurchaseOrder eq '4500000002'"), { headers })).status, 400);
    }
  });
  await t.test('All PO collections are read-only and available in company view', async () => {
    for (const entity of ['AllPOHeader', 'AllPOItem']) {
      const url = `${base}/api/open-po/${entity}`;
      const response = await fetch(url + '?$top=1');
      assert.equal(response.status, 200);
      const page = await response.json();
      assert.equal(page.value[0].PurchaseOrder, '4500000001');
      assert.equal(page['@odata.nextLink'], `/api/open-po/${entity}?$skip=1&$top=1`);
      assert.equal((await fetch(base + page['@odata.nextLink'])).status, 200);
      assert.equal((await fetch(url, { method: 'POST' })).status, 405);
      const headers = { 'X-Supplier-Access-Token': token, 'X-PO-Inbox-Access': 'true' };
      assert.equal((await fetch(url + '?poInbox=true', { headers })).status, 403);
    }
  });
  for (const endpoint of ['/api/odata/YY1_SUPPLIER_ONBOARDING?$top=50', '/api/rfq/odata/RFQ_Header?$top=50']) {
    const response = await fetch(base + endpoint);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('etag'), 'W/"test-etag"');
    const row = (await response.json()).d.results[0];
    if (endpoint.includes('RFQ_Header')) assert.equal(row.DocumentCurrency, 'INR');
    else assert.equal(row.SAP_UUID, uuid);
  }
  const created = await fetch(`${base}/api/odata/YY1_SUPPLIER_ONBOARDING`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ SupplierName: 'Test only' })
  });
  assert.equal(created.status, 201);
  await created.arrayBuffer();
  const patched = await fetch(`${base}/api/odata/YY1_SUPPLIER_ONBOARDING(guid'${uuid}')`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Supplier-Access-Token': token, 'If-Match': 'W/"test-etag"' },
    body: JSON.stringify({ Status: '2' })
  });
  assert.equal(patched.status, 204);
  assert.equal(patched.headers.get('etag'), 'W/"updated"');
  assert.deepEqual(writes.map(write => write.method), ['POST', 'PATCH']);
  for (const write of writes) {
    assert.equal(write.headers['x-csrf-token'], 'test-csrf');
    assert.equal(write.headers.cookie, 'SAP_SESSIONID=test-session; sap-usercontext=sap-client=100');
  }
  assert.deepEqual(writes[0].body, { SupplierName: 'Test only' });
  assert.deepEqual(writes[1].body, { Status: '2' });
  assert.equal(writes[1].headers['if-match'], 'W/"test-etag"');

  async function mail(endpoint, body) {
    return fetch(`${base}/api/mail/${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }
  const confirmation = await mail('send-confirmation', { toEmail: parent.SupplierEmail, accessToken: token });
  assert.equal(confirmation.status, 200);
  assert.equal((await confirmation.json()).status, 'success');
  const invitation = await mail('send-rfq-invitation', { rfqNumber: '7000000001', supplierNumber: '1001' });
  assert.equal(invitation.status, 200);
  assert.equal((await invitation.json()).email, parent.SupplierEmail);
  assert.equal(invitationItems.length, 1);
  const onboardedItem = invitationItems[0];
  assert.equal(onboardedItem.SupplierName, 'Bidder 1001');
  assert.equal(onboardedItem.SupplierEmail, parent.SupplierEmail);
  assert.equal(onboardedItem.AccessToken, token);
  assert.equal(onboardedItem.EmailSent, 'Yes');
  const duplicate = await mail('send-rfq-invitation', { rfqNumber: '7000000001', supplierNumber: '1001' });
  assert.equal(duplicate.status, 409);
  assert.match((await duplicate.json()).error, /Confirm before resending/);
  const resend = await mail('send-rfq-invitation', { rfqNumber: '7000000001', supplierNumber: '1001', resend: true });
  assert.equal(resend.status, 200);
  await resend.arrayBuffer();
  assert.equal(invitationItems.length, 1);
  await t.test('RFQ invitations save and reload additional specifications', async () => {
    const invitation = { rfqNumber: '7000000001', supplierNumber: '1001', resend: true };
    assert.equal(invitationHeader.Addtionalspecification, undefined);
    const oversized = await mail('send-rfq-invitation', { ...invitation, Addtionalspecification: 'x'.repeat(501) });
    assert.equal(oversized.status, 400);
    const editedText = 'x'.repeat(498) + '\ny';
    const edited = await mail('send-rfq-invitation', { ...invitation, Addtionalspecification: editedText });
    assert.equal(edited.status, 200);
    const read = await fetch(`${base}/api/rfq/email-details`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rfqNumbers: [invitation.rfqNumber] })
    });
    assert.equal(read.status, 200);
    assert.equal((await read.json()).specifications[invitation.rfqNumber], editedText);
    const cleared = await mail('send-rfq-invitation', { ...invitation, Addtionalspecification: '' });
    assert.equal(cleared.status, 200);
    assert.equal(invitationHeader.Addtionalspecification, '');
  });
  failEmailDetails = true;
  const trackingFailure = await mail('send-rfq-invitation', { rfqNumber: '7000000001', supplierNumber: '1001', resend: true });
  assert.equal(trackingFailure.status, 502);
  const trackingResult = await trackingFailure.json();
  assert.equal(trackingResult.emailSent, true);
  assert.equal(trackingResult.trackingSaved, false);
  failEmailDetails = false;
  const emailStatus = await fetch(`${base}/api/rfq/email-status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rfqNumbers: ['7000000001'] }) });
  assert.equal(emailStatus.status, 200);
  assert.deepEqual((await emailStatus.json()).existingRfqs, ['7000000001']);
  const emailDetailsResponse = await fetch(`${base}/api/rfq/email-details`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rfqNumbers: ['7000000001', '9999999999'] }) });
  assert.equal(emailDetailsResponse.status, 200);
  const emailStatuses = (await emailDetailsResponse.json()).statuses;
  assert.deepEqual(emailStatuses['7000000001'], { emailSend: 'Yes', emailDate: onboardedItem.LastEmailSentOnDate, emailTime: onboardedItem.LastEmailSentatTime });
  assert.deepEqual(emailStatuses['9999999999'], { emailSend: 'No', emailDate: '', emailTime: '' });
  const missing = await mail('send-rfq-invitation', { rfqNumber: '7000000001', supplierNumber: 'missing' });
  assert.equal(missing.status, 409);
  assert.match((await missing.json()).error, /not listed as a bidder/);
  const sendUnlinked = (supplierNumber, resend) => mail('send-rfq-invitation', {
    rfqNumber: '7000000001', supplierNumber, resend
  });
  const [unlinked, retryFailure] = await Promise.all([sendUnlinked('no-link'), sendUnlinked('retry')]);
  assert.equal(unlinked.status, 200);
  assert.equal((await unlinked.json()).email, fallbackEmail);
  const unlinkedItem = invitationItems.find(item => item.Supplier === 'no-link');
  assert.equal(unlinkedItem.SupplierName, 'Bidder no-link');
  assert.equal(unlinkedItem.SupplierEmail, '');
  assert.match(unlinkedItem.AccessToken, /^rfq_[a-f0-9]{64}$/);
  assert.equal(unlinkedItem.EmailSent, 'Yes');
  assert.equal(retryFailure.status, 502);
  const retryItem = invitationItems.find(item => item.Supplier === 'retry');
  assert.equal(retryItem.EmailSent, 'No');
  const retryToken = retryItem.AccessToken;
  assert.notEqual(retryToken, unlinkedItem.AccessToken);
  const retry = await sendUnlinked('retry');
  assert.equal(retry.status, 200);
  assert.equal(retryItem.EmailSent, 'Yes');
  assert.equal(retryItem.AccessToken, retryToken);
  const resendUnlinked = await sendUnlinked('no-link', true);
  assert.equal(resendUnlinked.status, 200);
  assert.equal(invitationItems.length, 3);

  const invitationHeaders = { 'X-Supplier-Access-Token': unlinkedItem.AccessToken };
  const invitedList = await fetch(`${base}/api/rfq/supplier`, { headers: invitationHeaders });
  assert.equal(invitedList.status, 200);
  assert.deepEqual((await invitedList.json()).d.results.map(row => row.RequestForQuotation), ['7000000001']);
  const readInvitedHeader = number => fetch(`${base}/api/rfq/odata/RFQ_Header?$filter=${encodeURIComponent(`RequestForQuotation eq '${number}'`)}`, { headers: invitationHeaders });
  const invitedRfq = await readInvitedHeader('7000000001');
  assert.equal(invitedRfq.status, 200);
  const unrelatedRfq = await readInvitedHeader('7000000002');
  assert.equal(unrelatedRfq.status, 403);
  const unrelatedQuote = await fetch(`${base}/api/rfq/quotation`, {
    method: 'POST', headers: { ...invitationHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ RFQNumber: '7000000002' })
  });
  assert.equal(unrelatedQuote.status, 403);
  const invitedQuote = await fetch(`${base}/api/rfq/quotation`, {
    method: 'POST', headers: { ...invitationHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ RFQNumber: '7000000001' })
  });
  assert.equal(invitedQuote.status, 200);
  assert.equal((await invitedQuote.json()).record.InvitationID, unlinkedItem.SAP_UUID);

  const auth = await mail('send-confirmation', { toEmail: 'auth-error@example.test', accessToken: token });
  assert.equal(auth.status, 502);
  assert.match((await auth.json()).error, /SMTP authentication failed/);
  const rejected = await mail('send-confirmation', { toEmail: 'rejected@example.test', accessToken: token });
  assert.equal(rejected.status, 502);
  assert.match((await rejected.json()).error, /rejected/);

  async function saveQuotation(body) {
    return fetch(`${base}/api/rfq/quotation`, { method: 'POST', headers: {
      'Content-Type': 'application/json', 'X-Supplier-Access-Token': token
    }, body: JSON.stringify(body) });
  }
  const quotation = { RFQNumber: '7000000002', InvitationID: 'untrusted-browser-value', Supplier: 'untrusted',
    HeaderRemarks: "Supplier's quotation", Items: [{ RFQItem: '00010', QuotedQuantity: 5, Price: '25.50', DeliveryDate: '2026-12-20' }] };
  const draft = await saveQuotation({ ...quotation, Status: '02' });
  assert.equal(draft.status, 200, await draft.text());
  const submitted = await saveQuotation({ ...quotation, Status: '03' });
  assert.equal(submitted.status, 200, await submitted.text());
  assert.equal(quotationSaves, 2);
  assert.equal(quotationItems.length, 0, 'the revised CBO stores supplier details only and not quotation lines');
  assert.equal(quotationPatches, 0);
  const invalid = await saveQuotation({ ...quotation, Items: [{ RFQItem: '00010', DeliveryDate: '2026-02-30' }] });
  assert.equal(invalid.status, 400);
  await invalid.arrayBuffer();
  assert.equal(quotationSaves, 2, 'invalid dates must fail before writing the header');

  for (const entity of ['OpenPOHeader', 'OpenPOItem', 'OpenPOItemHistorySum', 'OpenPOItemScheduleSum']) {
    const report = await fetch(`${base}/api/open-po/${entity}?$top=1`);
    assert.equal(report.status, 200);
    const page = await report.json();
    assert.equal(page.value[0].PurchaseOrder, '4500000001');
    assert.equal(page['@odata.nextLink'], `/api/open-po/${entity}?$skip=1&$top=1`);
    const continued = await fetch(base + page['@odata.nextLink']);
    assert.equal(continued.status, 200);
    await continued.arrayBuffer();
  }
  for (const [suffix, options, expected] of [
    ['OpenPOHeader', { headers: { 'X-Supplier-Access-Token': token } }, 403],
    ['OpenPOHeader', { headers: { Referer: `${base}/?token=${token}` } }, 403],
    ['OpenPOHeader?token=', {}, 403],
    ['OpenPOHeader', { method: 'POST' }, 405],
    ['OpenPOHeader?$top=101', {}, 400],
    ['OpenPOHeader?$expand=*', {}, 400],
    ['UnapprovedEntity', {}, 404]
  ]) {
    const denied = await fetch(`${base}/api/open-po/${suffix}`, options);
    assert.equal(denied.status, expected);
    await denied.arrayBuffer();
  }
});

test('Supplier drafts reuse the SAP quotation and CBO version across invitations and submission', { timeout: 10000 }, async t => {
  const token = 'rfq_' + 'a'.repeat(64);
  const replacementToken = 'rfq_' + 'b'.repeat(64);
  const seller = '0000000001';
  const rfq = '7000000001';
  const number = '8000000001';
  const foreign = { SupplierQuotation: '8000000002', Supplier: '0000000002', RequestForQuotation: rfq, QTNLifecycleStatus: '01' };
  const writes = [];
  let quotation;
  let price = '';
  let cboHeader;
  let cboItem;
  let failCboSubmit = true;
  const cboUuid = '33333333-3333-3333-3333-333333333333';
  const itemUuid = '44444444-4444-4444-4444-444444444444';
  const upstream = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const entity = url.pathname.split('/').pop();
    const reply = data => res.end(JSON.stringify({ d: data }));
    res.setHeader('Content-Type', 'application/json');
    if (req.headers['x-csrf-token'] === 'Fetch') {
      res.setHeader('X-CSRF-Token', 'csrf');
      return reply({ results: [] });
    }
    if (entity === 'YY1_ITEMNODE_RFQ_PORTAL') {
      const suppliedToken = url.searchParams.get('$filter').split("'")[1];
      return reply({ results: [{ AccessToken: suppliedToken, SAP_UUID: '11111111-1111-1111-1111-111111111111', Supplier: seller, RFQNumber: rfq }] });
    }
    if (entity === 'RFQ_Bidder') return reply({ results: [{ Supplier: seller, RequestForQuotation: rfq }] });
    if (entity === 'Bidderwise_Open_RFQ') return reply({ results: [{ Supplier: seller, RequestForQuotation: rfq }] });
    if (entity === 'RFQ_Header') return reply({ results: [{ RequestForQuotation: rfq, QuotationDeadline: '2027-01-01' }] });
    if (entity === 'A_SupplierQuotation') return reply({ results: [foreign, quotation].filter(Boolean) });
    const item = () => ({ SupplierQuotation: number, SupplierQuotationItem: '10', RequestForQuotationItem: '00010', NetPriceAmount: price });
    if (entity === 'to_SupplierQuotationItem') return reply({ results: [item()] });
    if (req.method === 'GET' && entity === `A_SupplierQuotation('${number}')`) return reply(quotation);
    if (entity === 'YY1_QUOTATIONPORTAL' && req.method === 'GET') return reply({ results: cboHeader ? [cboHeader] : [] });
    if (entity === 'YY1_QUOTATIONITEM_QUOTATIONPOR') return reply({ results: cboItem ? [cboItem] : [] });
    if (entity.startsWith('YY1_') || entity === 'to_QuotationItem') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const data = JSON.parse(Buffer.concat(chunks));
      if (entity === 'YY1_QUOTATIONPORTAL') {
        assert.equal(cboHeader, undefined);
        cboHeader = { ...data, SAP_UUID: cboUuid };
        return reply(cboHeader);
      }
      if (entity === 'to_QuotationItem') {
        assert.equal(cboItem, undefined);
        cboItem = { ...data, SAP_UUID: itemUuid };
        return reply(cboItem);
      }
      if (data.QuotationStatus === '02' && failCboSubmit) {
        failCboSubmit = false;
        res.statusCode = 502;
        return reply({});
      }
      Object.assign(entity.startsWith('YY1_QUOTATIONPORTAL(') ? cboHeader : cboItem, data);
      return reply({});
    }
    if (entity === 'A_SupplierQuotationItem') return reply({ results: [item()] });
    if (req.method === 'GET' && entity.startsWith('A_SupplierQuotationItem(')) return reply(item());
    writes.push(entity.split('(')[0]);
    if (entity === 'CreateFromRFQ') {
      quotation = { SupplierQuotation: number, Supplier: seller, RequestForQuotation: rfq, QTNLifecycleStatus: '01', QuotationSubmissionDate: '2026-12-01' };
      return reply(quotation);
    }
    if (entity.startsWith('A_SupplierQuotationItem(') && req.method === 'PATCH') {
      const body = [];
      for await (const chunk of req) body.push(chunk);
      price = JSON.parse(Buffer.concat(body)).NetPriceAmount;
      return reply(item());
    }
    if (entity === 'Submit') {
      assert.equal(url.searchParams.get('SupplierQuotation'), `'${number}'`);
      quotation.QTNLifecycleStatus = '02';
      return reply({ QTNLifecycleStatus: '02' });
    }
    res.statusCode = 404;
    reply({});
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => { upstream.closeAllConnections(); upstream.close(); });
  const root = `http://127.0.0.1:${upstream.address().port}/sap`;
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: '0', SAP_USERNAME: 'test', SAP_PASSWORD: 'test',
      SAP_ODATA_SERVICE_ROOT: root, SAP_RFQ_ODATA_SERVICE_ROOT: root,
      SAP_RFQ_PORTAL_ODATA_SERVICE_ROOT: root, SAP_QTN_PROCESS_SERVICE_ROOT: root, SAP_QUOTATION_CBO_SERVICE_ROOT: root },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(() => child.kill());
  const port = await new Promise((resolve, reject) => {
    let output = '';
    child.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(/listening on port (\d+)/);
      if (match) resolve(match[1]);
    });
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Test server exited: ${code}`)));
  });
  const base = `http://127.0.0.1:${port}/api/rfq`;
  const read = suffix => fetch(base + '/quotations' + suffix, { headers: { 'X-Supplier-Access-Token': replacementToken } });
  const companyBidders = await fetch(`${base}/odata/RFQ_Bidder?$filter=${encodeURIComponent(`RequestForQuotation eq '${rfq}'`)}`);
  assert.equal(companyBidders.status, 200);
  assert.deepEqual((await companyBidders.json()).d.results, [{ Supplier: seller, RequestForQuotation: rfq }]);
  const save = (body, accessToken = replacementToken) => fetch(base + '/quotation', {
    method: body.SupplierQuotation ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Supplier-Access-Token': accessToken },
    body: JSON.stringify({ RFQNumber: rfq, QuotationSubmissionDate: '2026-12-01', ...body })
  });

  const draft = await save({ Status: '01', HeaderRemarks: 'Draft note', PFCharges: '10.125', Items: [{ RFQItem: '00010', Price: '10.00', SpecialConditions: 'Keep dry' }] }, token);
  assert.equal(draft.status, 200);
  assert.equal((await draft.json()).status, '01');
  assert.equal(cboHeader.QuotationStatus, '01');
  assert.equal(cboHeader.HeaderRemarks, 'Draft note');
  assert.equal(cboItem.ItemRemarks, 'Keep dry');
  assert.equal((await save({ Status: '02' })).status, 409);
  const companyUrl = `http://127.0.0.1:${port}/company/api/quotations`;
  const anonymousCompanyList = await fetch(companyUrl);
  assert.equal(anonymousCompanyList.status, 200);
  assert.equal(anonymousCompanyList.headers.get('www-authenticate'), null);
  assert.equal((await fetch(companyUrl, { headers: { 'X-Supplier-Access-Token': token } })).status, 403);
  assert.equal((await fetch(`http://127.0.0.1:${port}/.env`)).status, 404);
  assert.deepEqual((await anonymousCompanyList.json()).results.map(row => [row.SupplierQuotation, row.itemCount]), [[foreign.SupplierQuotation, 0], [number, 1]]);
  const companyDetail = await fetch(companyUrl + '/' + number);
  assert.equal(companyDetail.status, 200);
  assert.equal((await companyDetail.json()).items[0].NetPriceAmount, '10.00');

  const { results } = await (await read(`?rfq=${rfq}`)).json();
  assert.deepEqual(results.map(row => row.SupplierQuotation), [number]);
  assert.deepEqual((await (await read('?mode=draft')).json()).results.map(row => row.SupplierQuotation), [number]);
  const editable = await (await read(`/${number}?mode=draft`)).json();
  assert.equal(editable.items[0].NetPriceAmount, '10.00');
  assert.equal(editable.items[0].ItemRemarks, 'Keep dry');
  assert.equal(editable.header.HeaderRemarks, 'Draft note');
  assert.equal(editable.header.PFCharges, '10.125');
  assert.equal(editable.header.VersionNo, '001');
  assert.equal((await save({ SupplierQuotation: foreign.SupplierQuotation })).status, 403);

  const submission = { SupplierQuotation: number, Status: '02', HeaderRemarks: 'Final note', Freight: '2.500',
    Items: [{ RFQItem: '00010', Price: '12.50', SpecialConditions: '' }] };
  const partial = await save(submission);
  assert.equal(partial.status, 502);
  assert.equal((await partial.json()).supplierQuotation, number);
  assert.equal(quotation.QTNLifecycleStatus, '02');
  assert.equal(cboHeader.QuotationStatus, '01');
  const submitted = await save(submission);
  assert.equal(submitted.status, 200);
  assert.equal((await submitted.json()).status, '02');
  assert.equal(cboHeader.QuotationStatus, '02');
  assert.equal(cboHeader.IsLatest, true);
  assert.equal(cboHeader.VersionNo, '001');
  assert.equal(cboItem.NetPriceAmount, '12.50');
  assert.equal(cboItem.ItemRemarks, '');
  assert.equal(cboHeader.HeaderRemarks, 'Final note');
  assert.equal(cboHeader.PFCharges, '10.125');
  assert.equal(cboHeader.Freight, '2.500');
  for (const lifecycle of ['02', '03', '04', '']) {
    quotation.QTNLifecycleStatus = lifecycle;
    assert.equal((await save({})).status, 409);
    assert.equal((await save({ SupplierQuotation: number })).status, 409);
    assert.equal((await read(`/${number}?mode=draft`)).status, 409);
    assert.deepEqual((await (await read('?mode=draft')).json()).results, []);
  }
  assert.deepEqual(writes, ['CreateFromRFQ', 'A_SupplierQuotationItem', 'A_SupplierQuotationItem', 'Submit']);
});

async function verifyQuotationFlow(t, supplierView) {
  const rfq = '7000000024';
  const supplier = '1000203';
  const number = '8000000011';
  const uuid = '11111111-1111-1111-1111-111111111111';
  const invitationToken = 'rfq_' + 'c'.repeat(64);
  const day = '/Date(1796083200000)/';
  const calls = [];
  let quotation;
  const parents = [];
  const children = [];
  const items = ['10', '20'].map((key, index) => ({
    SupplierQuotationItem: String(Number(key) + 20),
    RequestForQuotationItem: key.padStart(5, '0'),
    PurchasingDocumentItemText: `Material ${index + 1}`,
    DocumentCurrency: 'INR'
  }));
  let rejectSecondChild = true;
  const upstream = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const entity = url.pathname.split('/').pop();
    const reply = data => res.end(JSON.stringify({ d: data }));
    res.setHeader('Content-Type', 'application/json');
    if (req.headers['x-csrf-token'] === 'Fetch') {
      res.setHeader('X-CSRF-Token', 'csrf');
      return reply({ results: [] });
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
    if (entity === 'RFQ_Header') return reply({ results: [{ RequestForQuotation: rfq, QuotationDeadline: '2026-12-31', DocumentCurrency: 'INR' }] });
    if (entity === 'RFQ_Bidder') return reply({ results: [{ Supplier: supplier }] });
    if (entity === 'YY1_ITEMNODE_RFQ_PORTAL') {
      return reply({ results: [{ AccessToken: invitationToken, SAP_UUID: uuid, Supplier: supplier, RFQNumber: rfq }] });
    }
    if (entity === 'Bidderwise_Open_RFQ') {
      const filter = url.searchParams.get('$filter');
      assert.ok(filter.includes(`Supplier eq '${supplier}'`));
      assert.ok(filter.includes(`RequestForQuotation eq '${rfq}'`));
      return reply({ __count: '1', results: [{ Supplier: supplier, RequestForQuotation: rfq, SupplierName: 'Invited bidder' }] });
    }
    if (entity === 'Z_SUPPLIER_QTN_OPEN') {
      const filter = url.searchParams.get('$filter');
      assert.ok(filter.includes(`Supplier eq '${supplier}'`));
      return reply({ results: [
        quotation,
        { ...quotation, SupplierQuotation: '8000000098', Supplier: 'foreign' },
        { ...quotation, SupplierQuotation: '8000000099', QTNLifecycleStatus: '01' }
      ] });
    }
    if (entity === 'A_SupplierQuotation') return reply({ results: [
      { SupplierQuotation: '8000000099', QTNLifecycleStatus: '01' },
      ...(quotation ? [quotation] : [])
    ] });
    if (entity === 'CreateFromRFQ' && req.method === 'POST') {
      calls.push('create');
      assert.equal(url.searchParams.get('QuotationSubmissionDate'), "datetime'2026-12-01T00:00:00'");
      assert.equal(url.searchParams.get('Supplier'), `'${supplier}'`);
      quotation = { SupplierQuotation: number, Supplier: supplier, RequestForQuotation: rfq, QuotationSubmissionDate: day, QTNLifecycleStatus: '01', DocumentCurrency: 'INR' };
      return reply({ CreateFromRFQ: { SupplierQuotation: number } });
    }
    if (entity === 'to_SupplierQuotationItem') {
      calls.push(url.searchParams.has('$select') ? 'read keys' : 'read items');
      return reply({ results: items });
    }
    if (entity.startsWith('A_SupplierQuotation') && req.method === 'PATCH') {
      for (const field of ['PFCharges', 'InstallationSoftwareCharges', 'Freight', 'Insurance']) {
        assert.equal(Object.hasOwn(body, field), false);
      }
    }
    if (entity.startsWith('A_SupplierQuotationItem(') && req.method === 'PATCH') {
      if (Object.hasOwn(body, 'ScheduleLineDeliveryDate')) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: { message: 'Schedule line delivery date is read-only.' } }));
      }
      const item = items.find(item => entity.includes(`SupplierQuotationItem='${item.SupplierQuotationItem}'`));
      assert.ok(item);
      calls.push(`patch ${item.SupplierQuotationItem}`);
      Object.assign(item, body);
      return reply({});
    }
    if (entity === `A_SupplierQuotation('${number}')`) {
      if (req.method === 'PATCH') {
        calls.push('patch header');
        Object.assign(quotation, body);
        return reply({});
      }
      calls.push('read header');
      return reply(quotation);
    }
    if (entity === 'Submit') {
      calls.push('submit');
      quotation.QTNLifecycleStatus = '02';
      return reply({});
    }
    if (entity === 'YY1_QUOTATIONPORTAL') {
      if (req.method === 'GET') return reply({ results: parents });
      calls.push('post CBO');
      assert.equal(body.QuotationSubmissionDate, day);
      assert.equal(body.BindingPeriodValidityEndDate, null);
      assert.equal(body.IncotermsLocation1, "Supplier's depot");
      assert.equal(body.QuotationStatus, '02');
      assert.equal(body.Supplier, supplier);
      const parent = { ...body, SAP_UUID: parents.length ? '22222222-2222-2222-2222-222222222222' : uuid };
      parents.push(parent);
      return reply(parent);
    }
    if (entity.startsWith('YY1_QUOTATIONPORTAL(') && req.method === 'PATCH') {
      const parent = parents.find(row => entity.includes(row.SAP_UUID));
      assert.ok(parent);
      Object.assign(parent, body);
      return reply({});
    }
    if (entity === 'YY1_QUOTATIONITEM_QUOTATIONPOR') {
      const parentUuid = url.searchParams.get('$filter').split("'")[1];
      return reply({ results: children.filter(item => item.SAP_PARENT_UUID === parentUuid) });
    }
    if (entity.startsWith('YY1_QUOTATIONITEM_QUOTATIONPOR(') && req.method === 'PATCH') {
      Object.assign(children[0], body);
      return reply({});
    }
    if (entity === 'to_QuotationItem' && req.method === 'POST') {
      if (body.SupplierQuotationItem === '40' && rejectSecondChild) {
        rejectSecondChild = false;
        res.statusCode = 500;
        return reply({});
      }
      assert.equal(body.ScheduleLineDeliveryDate, '/Date(1798675200000)/');
      const parentUuid = url.pathname.split("'")[1];
      children.push({ ...body, SAP_UUID: uuid, SAP_PARENT_UUID: parentUuid });
      return reply({});
    }
    res.statusCode = 404;
    return reply({});
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => { upstream.closeAllConnections(); upstream.close(); });
  const root = `http://127.0.0.1:${upstream.address().port}/sap`;
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: '0', SAP_USERNAME: 'test', SAP_PASSWORD: 'test',
      SAP_ODATA_SERVICE_ROOT: root, SAP_RFQ_ODATA_SERVICE_ROOT: root, SAP_RFQ_PORTAL_ODATA_SERVICE_ROOT: root,
      SAP_QUOTATION_CBO_SERVICE_ROOT: root, SAP_QTN_PROCESS_SERVICE_ROOT: root, SAP_SUBMITTED_QUOTATION_ODATA_SERVICE_ROOT: root },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(() => child.kill());
  const port = await new Promise((resolve, reject) => {
    child.stdout.on('data', chunk => {
      const match = chunk.toString().match(/listening on port (\d+)/);
      if (match) resolve(match[1]);
    });
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Test server exited: ${code}`)));
  });
  const supplierHeaders = { 'X-Supplier-Access-Token': invitationToken };
  const api = `http://127.0.0.1:${port}/api`;
  const save = (number = rfq, invitation = supplierHeaders) => fetch(api + (supplierView ? '/rfq/quotation/from-rfq' : '/company/rfq/quotation'), {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(supplierView ? invitation : {}) },
    body: JSON.stringify({
      RFQNumber: number, Supplier: supplierView ? 'tampered' : supplier, QuotationSubmissionDate: '2026-12-01',
      SupplyLocation: "Supplier's depot", HeaderRemarks: 'Test quote', Status: '02',
      PFCharges: '10.125', InstallationSoftwareCharges: '25.000', Freight: '3.250', Insurance: '0',
      Items: items.map(item => ({
        RFQItem: item.RequestForQuotationItem, Price: '12.50', QuotedQuantity: '40',
        DeliveryDate: '2026-12-31', SpecialConditions: 'Keep dry'
      }))
    })
  });

  if (supplierView) {
    const url = api + '/rfq/odata/Bidderwise_Open_RFQ?$inlinecount=allpages';
    assert.equal((await fetch(url)).status, 404);
    const list = await fetch(url, { headers: supplierHeaders });
    const openRfqs = await list.json();
    assert.equal(list.status, 200, JSON.stringify(openRfqs));
    assert.equal(openRfqs.d.results[0].SupplierName, 'Invited bidder');
    assert.equal((await save(rfq, {})).status, 401);
    assert.equal((await save('7000000099')).status, 403);
  }
  const failure = await save();
  assert.equal(failure.status, 502);
  assert.equal((await failure.json()).supplierQuotation, number);
  assert.equal(parents[0].IsLatest, false);
  assert.equal(children.length, 1);
  assert.deepEqual(calls, ['create', 'patch header', 'read keys', 'patch 30', 'patch 40', 'read items', 'submit', 'read header', 'post CBO']);
  const retry = await save();
  const result = await retry.json();
  assert.equal(retry.status, 200, JSON.stringify(result));
  assert.equal(result.supplierQuotation, number);
  assert.equal(result.cbo.itemCount, 2);
  assert.equal(parents[0].PFCharges, '10.125');
  assert.equal(parents[0].InstallationSoftwareCharges, '25.000');
  assert.equal(parents[0].Freight, '3.250');
  assert.equal(parents[0].Insurance, '0');
  assert.equal(parents[0].IsLatest, true);
  assert.equal(children.length, 2);
  assert.equal(children[0].NetPriceAmount, '12.50');
  assert.equal(children[0].ItemRemarks, 'Keep dry');
  assert.equal(quotation.QTNLifecycleStatus, '02');
  assert.equal(children[0].ScheduleLineDeliveryDate, '/Date(1798675200000)/');
  assert.equal(calls.filter(call => call === 'create').length, 1);
  assert.equal(calls.filter(call => call === 'submit').length, 1);
  assert.equal((await save()).status, 409);

  const base = `http://127.0.0.1:${port}/company/api/quotations`;
  const detail = `${base}/${number}?mode=revise`;
  assert.equal((await fetch(detail)).status, 200);
  assert.equal((await fetch(detail, { method: 'PATCH', headers: { 'X-Supplier-Access-Token': 'test-token' } })).status, 403);
  const beforeList = calls.length;
  const list = await fetch(`${base}?mode=revise`);
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).results.map(row => row.SupplierQuotation), [number]);
  assert.equal(calls.length, beforeList);
  assert.equal((await fetch(detail).then(response => response.json())).items[0].NetPriceAmount, '12.50');
  const supplierDetail = `${api}/rfq/quotations/${number}?mode=revise`;
  if (supplierView) {
    const revisionList = `${api}/rfq/quotations?mode=revise`;
    assert.equal((await fetch(revisionList)).status, 401);
    const response = await fetch(revisionList, { headers: supplierHeaders });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).results.map(row => row.SupplierQuotation), [number]);
    assert.equal((await fetch(supplierDetail, { headers: supplierHeaders })).status, 200);
    for (const forbidden of ['8000000098', '8000000099']) {
      const foreign = `${api}/rfq/quotations/${forbidden}?mode=revise`;
      assert.equal((await fetch(foreign, { headers: supplierHeaders })).status, 404);
      assert.equal((await fetch(foreign, { method: 'PATCH', headers: supplierHeaders, body: '{}' })).status, 404);
    }
  }
  const revised = await fetch(supplierView ? supplierDetail : detail, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', ...(supplierView ? supplierHeaders : {}) },
    body: JSON.stringify({ PaymentTerms: '0001', PFCharges: '12.125', Insurance: '', Items: [{ SupplierQuotationItem: '30', NetPriceAmount: '15.250' }] })
  });
  const revisedResult = await revised.json();
  assert.equal(revised.status, 200, JSON.stringify(revisedResult));
  assert.equal(revisedResult.cbo.versionNo, '002');
  assert.deepEqual(parents.map(row => row.IsLatest), [false, true]);
  assert.equal(parents[1].HeaderRemarks, 'Test quote');
  assert.equal(parents[1].PaymentTerms, '0001');
  assert.equal(children.length, 4);
  assert.equal(children[0].NetPriceAmount, '12.50');
  assert.equal(children[2].NetPriceAmount, '15.250');
  assert.equal(children[2].ItemRemarks, 'Keep dry');
  const reloaded = await fetch(detail).then(response => response.json());
  assert.equal(reloaded.header.PaymentTerms, '0001');
  assert.equal(reloaded.header.VersionNo, '002');
  const historyUrl = supplierView
    ? `${api}/rfq/quotations/${number}?mode=history`
    : `${base}/${number}?mode=history`;
  const historyOptions = supplierView ? { headers: supplierHeaders } : {};
  const historyResponse = await fetch(historyUrl, historyOptions);
  assert.equal(historyResponse.status, 200);
  const { versions } = await historyResponse.json();
  assert.deepEqual(versions.map(version => version.VersionNo), ['002', '001']);
  for (const [index, version] of versions.entries()) {
    const snapshot = await fetch(`${historyUrl}&version=${version.SAP_UUID}`, historyOptions);
    assert.equal(snapshot.status, 200);
    const saved = await snapshot.json();
    assert.equal(saved.header.VersionNo, version.VersionNo);
    assert.equal(saved.items[0].NetPriceAmount, index === 0 ? '15.250' : '12.50');
  }
  const mismatched = await fetch(`${historyUrl}&version=99999999-9999-9999-9999-999999999999`, historyOptions);
  assert.equal(mismatched.status, 404);
  assert.equal(reloaded.header.PFCharges, '12.125');
  assert.equal(reloaded.header.InstallationSoftwareCharges, '25.000');
  assert.equal(reloaded.header.Freight, '3.250');
  assert.equal(reloaded.header.Insurance, null);
  assert.equal(reloaded.items[0].NetPriceAmount, '15.250');
  assert.equal(reloaded.items[0].CboDeliveryDate, '/Date(1798675200000)/');
  assert.equal(calls.filter(call => call === 'create').length, 1);
  assert.equal(calls.filter(call => call === 'submit').length, 1);
}

test('Company quotation saves SAP values to the CBO, resumes a partial copy, and versions submitted revisions',
  { timeout: 10000 }, t => verifyQuotationFlow(t, false));
test('Supplier quotation uses the invited bidder and shares the SAP and CBO save workflow',
  { timeout: 10000 }, t => verifyQuotationFlow(t, true));
