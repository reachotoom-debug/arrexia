// Offline rendering only. Server actions, navigation and external requests are unavailable.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../..');
const deps = createRequire(path.join(root, 'package.json'));
const ts = deps('typescript');
const React = deps('react');
const { renderToStaticMarkup } = deps('react-dom/server');
const h = React.createElement;
const unavailable = () => { throw new Error('Server actions are disabled in presentation fixtures'); };
let sourceOverrides = null;
function setSourceOverrides(sources) { sourceOverrides = sources; }
function load(relative, overrides = {}) {
  const cache = new Map();
  const stubs = {
    'next/link': { __esModule: true, default: ({ children, href, ...props }) => h('a', { ...props, href }, children) },
    'next/image': { __esModule: true, default: ({ unoptimized, ...props }) => h('img', props) },
    'next/navigation': { useRouter: () => ({ refresh: unavailable, push: unavailable }), usePathname: () => '/synthetic/payments', useSearchParams: () => new URLSearchParams() },
    '@/components/ui/use-toast': { useToast: () => ({ toast: unavailable }) },
    '../actions': { saveWorkspaceProfile: unavailable, deleteClient: unavailable, createReminderTemplate: unavailable, updateReminderTemplate: unavailable, deleteReminderTemplate: unavailable },
    '@/app/[workspaceId]/reminders/actions': { sendReminderAction: unavailable },
    '@/app/[workspaceId]/payments/_components/PaymentsBulkActions': { PaymentsBulkActions: () => null },
    './DeleteClientModal': { DeleteClientModal: () => null },
    './CollectionActionCell': { CollectionActionCell: () => h('span', null, 'Actions disabled in fixture') },
    './InvoicesBulkActions': { InvoicesBulkActions: () => null },
    './InvoicesTableUnarchiveButton': { SelectionContext: React.createContext(null), SelectionProvider: ({children}) => children },
    ...overrides,
  };
  function read(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = { exports: {} }; cache.set(file, mod);
    const relative = path.relative(root,file).replaceAll('\\','/');
    const source = sourceOverrides?.[relative] ?? fs.readFileSync(file, 'utf8');
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2020 } }).outputText;
    const localRequire = id => {
      if (id in stubs) return stubs[id];
      if (/server-only|supabase|sendEmail|openai|resend|nodemailer/.test(id) || (id.includes('/actions') && !id.startsWith('@/lib/actions/'))) throw new Error('Forbidden fixture dependency: ' + id);
      if (id.startsWith('@/') || id.startsWith('.')) {
        const base = id.startsWith('@/') ? path.join(root, id.slice(2)) : path.resolve(path.dirname(file), id);
        const resolved = [base, base+'.tsx', base+'.ts', path.join(base,'index.ts')].find(f => fs.existsSync(f) && fs.statSync(f).isFile());
        if (!resolved) throw new Error('Missing fixture dependency: ' + id);
        return read(resolved);
      }
      if (!['react','react/jsx-runtime','lucide-react','clsx','react-hook-form','@hookform/resolvers/zod','zod','@radix-ui/react-tooltip'].includes(id)) throw new Error('Unreviewed fixture dependency: '+id);
      return deps(id);
    };
    vm.runInNewContext(code, { exports: mod.exports, require: localRequire, URLSearchParams, console }, { filename:file });
    return mod.exports;
  }
  return read(path.join(root,relative));
}
const syntheticOverdue = [
  ['0114','Brightwave',48000,'2026-09-20',35,'high','GBP'],
  ['0116','Kite',180,'2026-08-19',67,'high','GBP'],
  ['0110','Cedar',4000,'2026-08-24',62,'high','GBP'],
  ['0117','Kite',240,'2026-09-04',51,'medium','GBP'],
  ['0118','Kite',150,'2026-09-24',31,'medium','GBP'],
  ['0108','Lumen',8200,'2026-10-14',11,'high','GBP'],
  ['0111','Cedar',6000,'2026-10-16',9,'high','GBP'],
  ['0113','Atlas',5400,'2026-10-10',15,'high','GBP'],
  ['0120','Orbit',15000,'2026-10-09',16,'high','USD'],
].map(([number,client,outstanding,dueDate,overdueDays,riskLevel,currency])=>({id:`synthetic-${number}`,invoiceNumber:`INV-${number}`,clientId:client,clientName:`Synthetic ${client}`,clientEmail:'billing@example.invalid',clientPhone:null,clientCountry:'United Kingdom',dueDate,outstanding,currency,displayStatus:'overdue',baseStatus:'sent',isOverdue:true,overdueDays,riskLevel,clientIsActive:true,clientArchivedAt:null,archivedAt:null}));
const { buildDailyActionCategories } = load('lib/actions/buildDailyActionCategories.ts');
const actionCategories = buildDailyActionCategories({invoices:syntheticOverdue,reminderEligibleInvoiceIds:new Set(syntheticOverdue.map(row=>row.id)),sentReminderDatesByInvoiceId:new Map(),defaultCurrency:'GBP',sentInvoiceCount:21,evaluationDate:'2026-10-25'});
const actionData = {
  ...actionCategories,
  collectionActions:actionCategories.collectionActions.map(row=>({...row,execution:{mode:'manual',clientEmail:'billing@example.invalid'},recommendedAction:row.isHighRisk?'Prioritize follow-up':'Review and send email'})),
  reminderActionsByInvoiceId:{}, eligibleReminders:[], businessName:'Synthetic Northbeam', workspaceTimeZone:'Europe/London', evaluationDate:'2026-10-25', automationEnabled:false,
};
const publicInvoice = {
  company:{name:'Synthetic Northbeam',logoUrl:null,addressLines:[],taxId:null,email:'billing@example.invalid',phone:null,website:null,city:null,country:'United Kingdom'},
  client:{name:'Synthetic client',company:null},invoiceNumber:'INV-0114',issueDate:'2026-09-06',dueDate:'2026-09-20',paymentTermsLabel:'Net 14',currency:'GBP',
  lineItems:[{name:'Synthetic service',description:null,quantity:1,unitPrice:48000,lineTotal:48000}],
  financials:{subtotal:48000,discountPercent:0,discountAmount:0,taxPercent:0,taxAmount:0,total:48000,amountPaid:0,outstanding:48000,currency:'GBP'},
  displayStatus:'overdue',overdueDays:35,notes:null,paymentInstructionLines:[],paymentDetails:{stripeDescriptor:'SYNTHETIC NORTHBEAM'},thankYouNote:'Thank you.',payInvoiceAvailable:false,
};
function fixtures() {
  const { KpiCard } = load('components/KpiCard.tsx');
  const { DollarSign } = deps('lucide-react');
  // Seed only client component state; preview/execute actions remain unavailable.
  let stateIndex = 0;
  const preview = {ok:true,header_ok:true,errors:[],rows:[{rowId:'synthetic-row',rowIndex:1,action:'insert',data:{name:'Synthetic Northbeam',email:'billing@example.invalid'},warnings:['Synthetic warning: review before import.']} ]};
  const { ImportClientsSection } = load('app/[workspaceId]/settings/import/_components/ImportClientsSection.tsx', {
    react:{...React,useState:initial=>React.useState(++stateIndex===2?preview:initial)},
    '../actions/clients':{previewClientsImport:unavailable,executeClientsImport:unavailable},
  });
  let paymentStateIndex=0;
  const { ImportPaymentsSection } = load('app/[workspaceId]/settings/import/_components/ImportPaymentsSection.tsx', {
    react:{...React,useState:initial=>React.useState(++paymentStateIndex===2?{ok:true,header_ok:true,errors:[],rows:[{rowId:'synthetic',rowIndex:1,action:'insert',data:{invoice_number:'INV-0101',amount:4800,currency:'GBP',payment_date:'2026-07-30',status:'completed',transaction_id:'SYNTHETIC-001'},warnings:['Synthetic warning: review before import.']}]}:initial)},
    '../actions/payments':{previewPaymentsImport:unavailable,executePaymentsImport:unavailable},
  });
  let invoiceStateIndex=0;
  const { ImportInvoicesSection } = load('app/[workspaceId]/settings/import/_components/ImportInvoicesSection.tsx', {
    react:{...React,useState:initial=>React.useState(++invoiceStateIndex===2?{ok:true,header_ok:true,errors:[],invoiceGroups:[{invoice_number:'INV-0101'}],rows:[{rowId:'synthetic',action:'insert',invoice_number:'INV-0101',client_name:'Synthetic client',computed_total:4800,currency:'GBP',items_count:2,validation_errors:[],validation_warnings:['Synthetic warning: review before import.']}]}:initial)},
    '../actions/invoices':{previewInvoicesImport:unavailable,executeInvoicesImport:unavailable,getWorkspaceClientsForSample:unavailable},
  });
  const { WorkspaceProfileForm } = load('app/[workspaceId]/settings/_components/WorkspaceProfileForm.tsx');
  const { InvoiceForm } = load('app/[workspaceId]/invoices/_components/InvoiceForm.tsx');
  const { BrandPreview } = load('components/settings/BrandPreview.tsx');
  const { PublicInvoiceView } = load('components/invoices/PublicInvoiceView.tsx');
  const { DailyActionCenterView } = load('app/[workspaceId]/actions/_components/DailyActionCenterView.tsx');
  const { PaymentsSearchInput } = load('app/[workspaceId]/payments/_components/PaymentsSearchInput.tsx');
  const { InvoicesTable } = load('app/[workspaceId]/invoices/_components/InvoicesTable.tsx');
  const { EntityCard } = load('components/ui/EntityCard.tsx');
  const { ArFocusView } = load('app/[workspaceId]/dashboard/_components/ArFocusView.tsx');
  const { ClientsCardView } = load('app/[workspaceId]/clients/_components/ClientsCardView.tsx');
  const { default: PaymentsTable } = load('components/payments/PaymentsTable.tsx');
  const { SuggestedRemindersTable } = load('app/[workspaceId]/reminders/_components/SuggestedRemindersTable.tsx');
  const { ReminderTemplatesSection } = load('app/[workspaceId]/settings/_components/ReminderTemplatesSection.tsx');
  const { formatKpiMoneyTotals } = load('lib/format/kpiMoney.ts');
  const label = formatKpiMoneyTotals([{currency:'GBP',amount:57100},{currency:'USD',amount:12000}], 'GBP');
  const allCurrencies = formatKpiMoneyTotals(['USD','EUR','GBP','JOD','AED','SAR','EGP'].map(currency=>({currency,amount:1234567.89})), 'GBP');
  return {
    totals: h('div',{className:'grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4'}, h(KpiCard,{label:'Total Amount Paid',value:label.value,valueTitle:label.value,wrapValue:true,supportingText:label.detail??'Net effective payments',icon:DollarSign,iconClassName:'text-emerald-600',iconContainerClassName:'bg-emerald-50'})),
    allCurrencies: h('div',{className:'grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4'}, h(KpiCard,{label:'All supported currencies',value:allCurrencies.value,valueTitle:allCurrencies.value,wrapValue:true,supportingText:allCurrencies.detail,icon:DollarSign,iconClassName:'text-emerald-600',iconContainerClassName:'bg-emerald-50'})),
    settings: h(WorkspaceProfileForm,{workspaceId:'synthetic',settings:{workspace:{name:'Synthetic Northbeam',email:'billing@example.invalid',taxNumber:'SYNTHETIC-123',country:'United Kingdom'},timezone:'Europe/London'}}),
    preview: h(ImportClientsSection,{workspaceId:'synthetic'}),
    paymentPreview: h(ImportPaymentsSection,{workspaceId:'synthetic'}),
    invoicePreview: h(ImportInvoicesSection,{workspaceId:'synthetic'}),
    invoice: h(InvoiceForm,{mode:'create',clients:[{id:'synthetic',name:'Synthetic client'}],workspaceId:'synthetic',defaultIssueDate:'2026-10-25',onSubmit:unavailable}),
    brand: h(BrandPreview,{fallbackWorkspaceName:'Synthetic Northbeam'}),
    public: h(PublicInvoiceView,{invoice:publicInvoice}),
    actions: h(DailyActionCenterView,{workspaceId:'synthetic',data:actionData,holds:Object.fromEntries(actionData.collectionActions.map(({id})=>[id,'clear'])),greeting:'25 October 2026',pagination:{currentPage:1,totalPages:1,totalItems:9,pageSize:10}}),
    search: h(PaymentsSearchInput,{initialQ:'Synthetic payment',workspaceId:'synthetic'}),
    priorities: h(InvoicesTable,{workspaceId:'synthetic',searchParams:{},invoices:[
      {id:'synthetic-high',invoice_number:'INV-0111',client_name:'Synthetic Cedar',displayStatusNormalized:'overdue',issue_date:'2026-09-01',due_date:'2026-10-16',total:9000,totalPaid:3000,outstanding:6000,currency:'GBP',risk:'high',overdueDays:9,archived_at:null},
      {id:'synthetic-medium',invoice_number:'INV-0117',client_name:'Synthetic Kite',displayStatusNormalized:'overdue',issue_date:'2026-08-05',due_date:'2026-09-04',total:240,totalPaid:0,outstanding:240,currency:'GBP',risk:'medium',overdueDays:51,archived_at:null},
      {id:'synthetic-low',invoice_number:'SYN-LOW',client_name:'Synthetic low priority',displayStatusNormalized:'overdue',issue_date:'2026-09-16',due_date:'2026-10-16',total:100,totalPaid:0,outstanding:100,currency:'GBP',risk:'low',overdueDays:9,archived_at:null},
    ]}),
    clientCard: h(EntityCard,{title:'Synthetic client',subtitle:'billing@example.invalid',meta:'+447700900000',status:'Active'}),
    clients: h(ClientsCardView,{workspaceId:'synthetic',searchParams:{},clients:[{id:'synthetic',name:'Synthetic client',company:'Synthetic company',email:'billing@example.invalid',whatsapp:'+447700900000',whatsapp_phone:'+447700900000',country:'United Kingdom',payment_terms:30,status:'active',is_active:true,archived_at:null,outstanding:5200,outstandingByCurrency:{GBP:5200}}]}),
    arFocus: h(ArFocusView,{workspaceId:'synthetic',data:{defaultCurrency:'GBP',arFocus:{overdueInvoicesCount:8,collectibleOutstanding:88320,overdueAmount:72170,highRiskExposure:71780,overdueInvoices:[],topOverdueClients:[]},riskOverview:{high:{invoiceCount:2,amount:4180},medium:{invoiceCount:4,amount:53790},low:{invoiceCount:2,amount:14200}}}}),
    archivedInvoice: h(InvoiceForm,{mode:'edit',clients:[],workspaceId:'synthetic',defaultIssueDate:'2026-10-25',onSubmit:unavailable,isArchived:true}),
    templates: h(ReminderTemplatesSection,{workspaceId:'synthetic',workspaceTimeZone:'Europe/London',templates:[
      {id:'synthetic-template',name:'Friendly payment reminder',description:null,channel:'email',subject:'Reminder for invoice {{invoice_number}}',body:'Synthetic reminder content.',is_enabled:true,is_default:true,created_at:'2026-10-25T10:00:00Z',updated_at:'2026-10-25T10:00:00Z'},
      {id:'synthetic-disabled',name:'Disabled follow-up template',description:null,channel:'email',subject:'Follow-up for invoice {{invoice_number}}',body:'Synthetic reminder content.',is_enabled:false,is_default:false,created_at:'2026-10-25T10:00:00Z',updated_at:'2026-10-25T10:00:00Z'},
    ]}),
    paymentCards: h(PaymentsTable,{workspaceId:'synthetic',searchParams:{},currentPage:1,totalPages:1,totalCount:2,anyPaymentsCount:2,view:'default',status:'all',sort:null,dir:'desc',q:'',rows:[
      {id:'synthetic-payment-gbp',workspace_id:'synthetic',invoice_id:'synthetic-invoice',businessPaymentDate:'2026-07-30',paymentDateRaw:'2026-07-30',createdAt:'2026-10-25T10:00:00Z',updated_at:'2026-10-25T10:00:00Z',amount:4800,currency:'GBP',method:'bank_transfer',status:'completed',transaction_id:'SYNTHETIC-GBP',notes:null,payment_provider:null,invoice_number:'INV-0101',client_name:'Synthetic Harbor',archived_at:null},
      {id:'synthetic-payment-usd',workspace_id:'synthetic',invoice_id:'synthetic-usd-invoice',businessPaymentDate:'2026-09-15',paymentDateRaw:'2026-09-15',createdAt:'2026-10-25T10:00:00Z',updated_at:'2026-10-25T10:00:00Z',amount:12000,currency:'USD',method:'bank_transfer',status:'completed',transaction_id:'SYNTHETIC-USD',notes:null,payment_provider:null,invoice_number:'INV-0119',client_name:'Synthetic Orbit',archived_at:null},
    ]}),
    reminderCards: h(SuggestedRemindersTable,{workspaceId:'synthetic',searchParams:{},reminders:[
      {id:'synthetic-reminder',invoice_id:'synthetic-invoice-108',invoice_number:'INV-0108',status:'overdue',due_date:'2026-10-14',outstanding:8200,currency:'GBP',client:{id:'synthetic-lumen',name:'Synthetic Lumen',email:'billing@example.invalid'},days_from_due:11,tag:'overdue',is_overdue:true,client_name:'Synthetic Lumen',client_email:'billing@example.invalid',rule_id:'synthetic-rule',rule_name:'Synthetic overdue follow-up',rule_label:'After due date',trigger_type:'after_due',offset_days:11,reason_label:'11 days overdue',human_rule_label:'After due date',template_id:'synthetic-template',scheduled_date:'2026-10-25'},
    ]}),
  };
}
module.exports = { load, h, renderToStaticMarkup, fixtures, actionData, publicInvoice, root, setSourceOverrides };
