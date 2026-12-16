# Supplier onboarding OData reference

- Metadata file: `YY1_SUPPLIER_ONBOARDING_CDS.metadata.xml` (copied from the supplied `Metadata New.xml`).
- Status value list response: `supplier-onboarding-status-values.json` (provided with the request; entity set `YY1_SUPPLIERONBOARDINGSTATUS`).
- Parent entity set: `YY1_SUPPLIER_ONBOARDING`.
- Parent status fields: `Status` (`Edm.String`, max length 30, text association `Status_Text`) and `Status_Text` (read-only description).
- Purchase decision log entity set: `YY1_PURCHASEAPPROVAL_SUPPLI000`; navigation `to_PurchaseApproval`; properties `ActionID`, `SupplierID`, `ActionTakenBy`, `ActionTakenOn`, `PurchaseApprComment`, `Status`.
- Finance decision log entity set: `YY1_FINANCEAPPROVAL_SUPPLIER_O`; navigation `to_FinanceApproval`; properties `ActionID`, `SupplierID`, `ActionTakenBy`, `ActionTakenOn`, `FinanceApprComment`, `Status`.

## Workflow status codes

| Code | Description |
|---|---|
| 1 | Submitted |
| 2 | Drafted by Supplier |
| 3 | Under Review of Purchase |
| 4 | Approved by Purchase |
| 5 | Rejected by Purchase |
| 6 | Sent Back by Purchase |
| 7 | Under Review of Finance |
| 8 | Approved by Finance |
| 9 | Rejected by Finance |
| 10 | Sent Back by Finance |
| 11 | Overall Approved |

Supplier draft save sets parent status `2`; supplier submission sets `3`. Purchase decisions are logged under `to_PurchaseApproval` and set statuses `4`/`5`/`6`. Finance decisions are logged under `to_FinanceApproval` and set statuses `8`/`9`/`10`.


## Business Partner creation reference

- Metadata file: `API_BUSINESS_PARTNER.metadata.xml` (copied from the supplied `BP Metadata.xml`).
- Service root: `https://<SAP host>/sap/opu/odata/sap/API_BUSINESS_PARTNER`.
- Business Partner creation entity: `A_BusinessPartner`.
- Supplier data entity: `A_Supplier`; purchasing organization relationship: `to_SupplierPurchasingOrg`.
- Deep insert relationships used for supplier creation: `to_BusinessPartnerRole`, `to_BusinessPartnerAddress`, `to_EmailAddress`, `to_PhoneNumber`, and `to_BusinessPartnerBank`.
- The portal uses `BusinessPartnerIDByExtSystem` with the CBO onboarding ID as an idempotency key, and requests both `BusinessPartner` and `Supplier` in the response/readback.
- CBO SAP Creation entity: `YY1_SAPCREATION_SUPPLIER_ONBOA`; parent navigation: `to_SAPCreation`; fields written: `SupplierID`, `BPNumber`, `SupplierNumber`, and `ErrorMessage`.

The service root defaults to the same host as `SAP_ODATA_SERVICE_ROOT`. Set `SAP_BP_ODATA_SERVICE_ROOT` in `.env` or the Cloud Foundry app environment if the Business Partner service is hosted elsewhere.

## RFQ service reference

- Metadata file: `Z_RFQ_SUPP_PORTAL_SB.metadata.xml` (copied from the supplied `Z_RFQ_SUPP_PORTAL_SB.xml`).
- Service root: `https://<SAP host>/sap/opu/odata/sap/Z_RFQ_SUPP_PORTAL_SB`.
- Entity sets: `RFQ_Header`, `RFQ_Bidder`, and `RFQ_Item`. The metadata marks these sets read-only.
- The RFQ Inbox uses the header set with server-side filters and paging. Opening an RFQ reads its header, item rows, and bidder rows.
- `RFQ_Bidder` includes `Email` (`Edm.String`, maximum 241 characters); the RFQ detail page displays it and invitation sends use it for bidders without an onboarding CBO record. Bidders linked to Supplier Registration use their onboarding email and access token. Other bidders receive a unique RFQ-scoped token saved with their email in the RFQ portal CBO.
- Before sending, the portal creates or reuses the `YY1_RFQ_PORTAL` header by `RFQNumber`. A new header stores `RFQNumber`, `RFQdueDate`, and `Currency` from `RFQ_Header`. Each bidder has a `to_ItemNode` row with `RFQNumber`, `Supplier`, `SupplierName`, `SupplierEmail`, and `AccessToken`. `SupplierEmail` supports up to 100 characters in the supplied CBO metadata; addresses longer than that are rejected rather than truncated.
- Metadata file: `YY1_RFQ_PORTAL_CDS.metadata.xml`. The `YY1_RFQ_PORTAL` header stores Company View RFQ specifications in `Addtionalspecification` (500 characters). List and detail editors share a draft per RFQ, which is written by the invitation workflow.
- New items start with `EmailSent = No`. After SMTP accepts an invitation, the portal updates that bidder's item to `EmailSent = Yes`, with `LastEmailSentOnDate` and `LastEmailSentatTime`. The Company view asks for confirmation when selected RFQs already have a CBO header. Retries and resends reuse the existing supplier item and its generated token.
- The RFQ Inbox shows the most recent send recorded on a supplier item for each RFQ. RFQs without a sent item show `No` with a blank date and time.
- The service root defaults to the same SAP host as `SAP_ODATA_SERVICE_ROOT`. Configure `SAP_RFQ_ODATA_SERVICE_ROOT` in `.env` or the Cloud Foundry app environment when it differs.

## Supplier quotation comparison service

- Metadata file: `YY1_SUPPQTNCOMPARE_CDS.metadata.xml` (copied from the supplied `YY1_SUPPQTNCOMPARE_CDS.xml`).
- Service root: `/sap/opu/odata/sap/YY1_SUPPQTNCOMPARE_CDS`; entity set `YY1_SuppQtnCompare` is read-only.
- Company View RFQ suggestions display `RFQNumber`, `RFQDescription`, `PurchasingDocumentCategory`, `CompanyCode`, `PurchasingOrganization`, and `CreatedByUser`. Search matches a substring in any of these values, including partial RFQ numbers.

## Standard supplier quotation service

- Metadata file: `API_QTN_PROCESS_SRV.metadata.xml` (copied from the supplied `API_QTN_PROCESS_SRV.xml`). Service root environment variable: `SAP_QTN_PROCESS_SERVICE_ROOT`; it defaults to `/sap/opu/odata/sap/API_QTN_PROCESS_SRV` on the configured SAP tenant.
- The portal validates the RFQ assignment against `RFQ_Bidder` and the access token against the RFQ CBO or Supplier Onboarding CBO.
- First save calls `POST CreateFromRFQ` with `QuotationSubmissionDate`, `Supplier`, and `RequestForQuotation`, then patches matching `A_SupplierQuotationItem` entries using the returned `SupplierQuotation` number. The submission date is an explicit supplier input and must be earlier than the RFQ deadline. Price maps to `NetPriceAmount` with `NetPriceQuantity = 1`; quoted quantity maps to `ScheduleLineOrderQuantity`. The expected delivery date is stored in the quotation CBO item because the standard quotation API treats its delivery date as read-only.
- Header payment terms, Incoterms, transfer location, and quotation validity map to the matching standard quotation properties. Submitting calls the `Submit` function import. A draft quotation number is returned to the browser and reused for later edits; the server verifies that it belongs to the invited supplier and RFQ.
## Supplier View submitted quotation revisions

Supplier View uses the same submitted quotation source as Company View by default. To use the `Z_SUPPLIER_QTN_OPEN` entity set for Supplier View, set `SAP_SUBMITTED_QUOTATION_ODATA_SERVICE_ROOT` to the SAP service root exposing it. The server filters by the supplier resolved from the invitation token and verifies the quotation before opening or applying a revision. Revision saves use the existing standard quotation and CBO workflow. Supplier drafts can still be opened from the link shown after saving a draft.

## Quotation portal CBO

- Metadata file: `YY1_QUOTATIONPORTAL_CDS.xml`. Set `SAP_QUOTATION_CBO_SERVICE_ROOT` if the service root differs from `/sap/opu/odata/sap/YY1_QUOTATIONPORTAL_CDS` on the configured SAP tenant.
- Company View and Supplier View synchronize saved SAP quotations to `YY1_QUOTATIONPORTAL` with item records under `to_QuotationItem`. Header remarks and item special conditions are stored as `HeaderRemarks` and `ItemRemarks` in the quotation CBO.
- Supplier drafts reuse their SAP quotation number and CBO version when saved again or submitted. The portal marks the CBO version as latest after saving its header and items.

## Open purchase orders (OData V4)

`Z_OPENPO_SUPP_PORTAL.xml` is the exported metadata for the `z_openpo_supp_portal_sb` service binding. It defines six entity sets. Open PO Report uses `OpenPOHeader` (20 fields), `OpenPOItem` (66 fields), `OpenPOItemHistorySum` (8 fields), and `OpenPOItemScheduleSum` (7 fields). The detail view reads those collections filtered by `PurchaseOrder`.

**View / Download PO** uses `AllPOHeader` (20 fields) for the list and PO suggestions, and both `AllPOHeader` and `AllPOItem` (66 fields) for details filtered by `PurchaseOrder`. The `/api/open-po/` proxy serves these two collections in company view. If the app reports `Unknown Open PO entity.` for either collection, restart the local Node server or redeploy the running app so it loads the updated proxy allowlist.

Configure `SAP_OPEN_PO_ODATA_SERVICE_ROOT` if the service differs from `/sap/opu/odata4/sap/z_openpo_supp_portal_sb/srvd_a2x/sap/z_openpo_supp_portal_sd/0001` on the configured SAP tenant. The integration is GET-only and uses V4 `Edm.Date`, `value`, `@odata.count`, and `@odata.nextLink`. Continuation links are validated and rewritten through the same proxy. Field coverage is checked against the supplied XML by `npm test`.
