# Figures that are corrected or added a second time: newer exports, advances, leave, payments without an order, old delivered orders, swapped dates. Needs the test gateway running, freshly seeded.
import subprocess,datetime,os,json,urllib.request
from playwright.sync_api import sync_playwright
import openpyxl
n=0; bad=0; SOFT=os.environ.get('SOFT')
def sql(q): r=subprocess.run(['psql','-h','/tmp','-p','54329','-U','postgres','-d','crm','-Atc',q],capture_output=True,text=True); assert r.returncode==0,r.stderr; return r.stdout.strip()
def ok(name,cond,extra=''):
    global n,bad
    print('ok' if cond else 'FAIL',name,'' if cond else extra); n+=1; bad+=not cond; assert cond or SOFT,name
T=datetime.date.today(); first=T.replace(day=1); prev=first-datetime.timedelta(days=1); pm=prev.strftime('%Y-%m'); G='http://127.0.0.1:54330'
def http(path,body=None,tok=None,method=None):
    q=urllib.request.Request(G+path,data=None if body is None else json.dumps(body).encode(),method=method,headers={'content-type':'application/json','prefer':'return=representation',**({'authorization':'Bearer '+tok} if tok else {})})
    try: r=urllib.request.urlopen(q); return r.status,json.loads(r.read() or 'null')
    except urllib.error.HTTPError as e: return e.code,json.loads(e.read() or 'null')
tok=lambda who: http('/auth/v1/token',{'email':who,'password':'demo'})[1]['access_token']
def book(path,head,rows):
    w=openpyxl.Workbook(); s=w.active; s.append(head); [s.append(r) for r in rows]; w.save(path)
with sync_playwright() as p:
    b=p.chromium.launch(); pages=[]
    def as_(role,w=1366,h=768):
        c=b.new_context(viewport={'width':w,'height':h},timezone_id='Asia/Kolkata'); c.add_init_script("window.EPS_TEST_URL='http://127.0.0.1:54330';window.EPS_TEST_KEY='pub'"); g=c.new_page(); g.set_default_timeout(8000); g.errs=[]
        g.on('dialog',lambda x:x.accept()); g.on('pageerror',lambda e:g.errs.append(str(e))); g.on('console',lambda m:g.errs.append(m.text) if m.type=='error' and 'websocket' not in m.text and '400' not in m.text and 'ERR_FAILED' not in m.text and 'No connection' not in m.text else None); pages.append(g)
        g.goto('http://127.0.0.1:4174/'); g.fill('#em','accounts@epsworldwide.in' if role=='accounts' else role+'@demo.eps'); g.fill('#pw','demo'); g.click('form .primary'); g.wait_for_selector('#view .head'); g.wait_for_timeout(400); return g
    def go(g,v): g.evaluate("location.hash='#/home'"); g.wait_for_timeout(300); g.evaluate(f"location.hash='#/{v}'"); g.wait_for_timeout(900)
    toast=lambda g: g.evaluate("document.querySelector('#toasts')?.innerText||''")
    last='dialog:last-of-type '
    def part(name,f):
        try: f()
        except Exception as e:
            if not SOFT: raise
            ok(name+' (stopped)',False,str(e).split('\n')[0][:160])
    a=as_('accounts')
    # ---- Billing check: a newer file of the same month
    month='2026-08'; H=['AWB No','Booking Date','Weight','Amount']; C=['EPS AWB','Forwarding No','Client Name','Invoice No','Booking Date','Weight','Amount']
    cour=lambda k,d=8: [[f'71{d:02d}{1000+i}',f'{i%28+1:02d}/0{d}/2026',1,120] for i in range(k)]
    cli=lambda k,inv=True,d=8: [[f'62{d:02d}{1000+i}',f'71{d:02d}{1000+i}','Lotus Garments',f'{2000+i%5}' if inv else '',f'{i%28+1:02d}/0{d}/2026',1,200] for i in range(k)]
    def add(side,path,stated,mon,party=None):
        a.click(f'[data-act=add][data-id={side}]'); a.fill('#f-month',mon); a.set_input_files('#bf',path); a.wait_for_selector('#sum .strip')
        if party: a.fill('#f-party',party); a.press('#f-party','Tab')
        a.fill('#f-stated',str(stated)); a.wait_for_timeout(200); s=a.inner_text('#sum'); a.click('dialog footer .primary'); a.wait_for_timeout(1500); return s
    def show(mon): a.select_option('#mo',mon); a.wait_for_timeout(900); return a.inner_text('#view')
    def bills():
        go(a,'billing'); book('/tmp/a-c.xlsx',H,cour(100)); book('/tmp/a-1.xlsx',C,cli(90)); book('/tmp/a-2.xlsx',C,cli(100))
        add('courier','/tmp/a-c.xlsx',12000,month,'DTDC'); add('client','/tmp/a-1.xlsx',18000,month); ok('ten are not billed yet','₹6,000' in show(month),a.inner_text('#view .strip'))
        add('client','/tmp/a-2.xlsx',20000,month); q=a.inner_text(last) if a.locator('dialog').count() else ''; ok('a newer export is recognised','newer version of a-1.xlsx' in q and '90 of the 90' in q,q[:200])
        if q: a.click(last+'button[value=replace]'); a.wait_for_timeout(1800)
        v=show(month); ok('the old one is replaced','a-1.xlsx' not in v and 'a-2.xlsx' in v); ok('profit is 20,000 less 12,000','₹8,000' in v and '40%' in v and '₹26,000' not in v,a.inner_text('#view .strip')); ok('and the dashboards are told the same',sql(f"select (found->>'net')::numeric::int from bill_summary where month='{month}'")=='8000')
        # Kept both by mistake: an invoice line still counts once
        add('client','/tmp/a-1.xlsx',18000,month); ok('an older, shorter file is asked about too','newer version' in a.inner_text(last)); a.click(last+'button[value=both]'); a.wait_for_timeout(1800); v=show(month); ok('kept both: each invoice line counts once','₹8,000' in v and '40%' in v and 'counted once' in v,a.inner_text('#view .strip'))
    part('bills',bills)
    def sent():
        m2='2026-05'; book('/tmp/a-c8.xlsx',H,cour(80,5)); book('/tmp/a-cf.xlsx',H,cour(100,5)); book('/tmp/a-j.xlsx',C,cli(100,False,5)); go(a,'billing'); add('courier','/tmp/a-c8.xlsx',9600,m2,'Gati'); add('courier','/tmp/a-cf.xlsx',12000,m2,'Gati'); q=a.inner_text(last) if a.locator('dialog').count() else ''; ok('a complete courier bill after a part of it is recognised','newer version of a-c8.xlsx' in q,q[:200])
        if q: a.click(last+'button[value=replace]'); a.wait_for_timeout(1800)
        add('client','/tmp/a-j.xlsx',20000,m2); v=show(m2); ok('nothing is claimed from the courier by mistake','₹9,600 to claim' not in v and '₹8,000' in v,a.inner_text('#view .strip'))
        # Two rows charged again on a small second bill are still a claim, without a question
        book('/tmp/a-s.xlsx',H,cour(2,5)); add('courier','/tmp/a-s.xlsx',240,m2,'Gati'); ok('a small second bill is not taken for a new version',a.locator('dialog').count()==0); ok('and is claimed back','₹240 to claim' in show(m2),a.inner_text('#view .strip'))
    part('resent',sent)
    # ---- Day and month swapped by Excel
    def dates():
        R=[]
        for i in range(60):
            d=i%28+1; R.append([f'8100{1000+i}',datetime.datetime(2026,d,9) if d<=12 else f'{d}/09/2026',1,100])
        book('/tmp/a-d.xlsx',H,R); go(a,'billing'); s=add('courier','/tmp/a-d.xlsx',6000,'2026-09','Aramex'); ok('swapped dates are noticed','swapped day and month' in s,s[-300:]); ok('and put right',sql("select count(*) from bill_lines where party='Aramex' and to_char(line_date,'YYYY-MM')='2026-09'")=='60',sql("select min(line_date)||' '||max(line_date) from bill_lines where party='Aramex'"))
        # A sheet with real dates is left alone
        book('/tmp/a-e.xlsx',H,[[f'8200{1000+i}',datetime.datetime(2026,9,i%28+1),1,100] for i in range(40)]); s=add('courier','/tmp/a-e.xlsx',4000,'2026-09','UPS'); ok('real dates stay',sql("select count(*) from bill_lines where party='UPS' and to_char(line_date,'YYYY-MM')='2026-09'")=='40' and 'swapped' not in s,s[-200:])
        a.click('[data-act=add][data-id=courier]'); a.fill('#f-month','2026-03'); a.set_input_files('#bf','/tmp/a-e.xlsx'); a.wait_for_selector('#sum .strip'); ok('the wrong month is pointed out','40 of 40 dates are not in March 2026' in a.inner_text('#sum'),a.inner_text('#sum')); a.click('dialog [data-act=x]'); a.wait_for_timeout(300)
    part('dates',dates)
    # ---- Payroll: an advance typed by mistake
    def advance():
        a.evaluate("localStorage.setItem('eps_paytab','\"pay\"')"); go(a,'payroll'); a.select_option('#mo',pm); a.wait_for_timeout(900); cell=a.locator('#grid tr:has-text("Rohit Desai") [data-k=advance]'); save=lambda:(a.click('.savebar .primary') if a.is_visible('.savebar') else None, a.wait_for_timeout(1000)); owes=lambda: float(sql("select advance from payroll_employees where name='Rohit Desai'"))
        cell.fill('5000'); cell.press('Tab'); a.wait_for_timeout(300); ok('nobody pays back what they do not owe',float(cell.input_value())==0 and 'owes no advance' in toast(a),(cell.input_value(),toast(a))); save(); cell.fill('0'); cell.press('Tab'); save(); ok('and no debt appears',owes()==0,owes())
        sql("update payroll_employees set advance=3000 where name='Rohit Desai'"); go(a,'payroll'); a.select_option('#mo',pm); a.wait_for_timeout(900); cell.fill('3000'); cell.press('Tab'); save(); ok('a real advance is taken back',owes()==0,owes()); cell.fill('1000'); cell.press('Tab'); save(); ok('a correction gives back exactly the difference',owes()==2000,owes()); cell.fill('3000'); cell.press('Tab'); save(); ok('and can be put back',owes()==0 and float(cell.input_value())==3000,owes())
        t=tok('accounts@epsworldwide.in'); sr=sql("select sr_no from payroll_employees where name='Rohit Desai'"); rev=sql(f"select rev from payroll_entries where sr_no={sr} and month='{pm}'"); s,r=http(f'/rest/v1/payroll_entries?sr_no=eq.{sr}&month=eq.{pm}',{'advance':9000,'seen':int(rev)},t,'PATCH'); ok('the database refuses it as well',s>=400 and 'owes only' in str(r),r)
    part('advance',advance)
    # ---- A new leave balance does not change a salary that is paid
    def leave():
        sql(f"update payroll_entries set attendance=attendance||'{{\"1\":\"A\",\"2\":\"A\",\"3\":\"A\",\"4\":\"A\"}}'::jsonb, seen=rev where month='{pm}' and sr_no=(select sr_no from payroll_employees where name='Pooja Nair')"); net=lambda:(go(a,'payroll'),a.select_option('#mo',pm),a.wait_for_timeout(900),a.locator('#grid tr:has-text("Pooja Nair") td:nth-child(16)').inner_text())[-1]; was=net()
        go(a,'staff'); a.click('#t tr:has-text("Pooja Nair")'); a.fill('#f-leave_pending','0'); a.click('dialog .primary'); a.wait_for_timeout(900); now=net(); ok('a new leave balance leaves saved months alone',was==now,(was,now)); ok('every saved month keeps its own leave',sql("select count(*) from payroll_entries where leave_opening is null")=='0')
    part('leave',leave)
    # ---- A payment without an order, from somebody who owes money
    c=as_('collections')
    who=sql("select customer_name||'|'||phone||'|'||sum(amount-amount_paid+amount_refunded)::int||'|'||count(*) from orders where payment_tracked and shipment_status<>'cancelled' and amount-amount_paid+amount_refunded>1500 group by customer_name,phone having count(*)>1 order by 1 limit 1").split('|'); name,phone,due,cnt=who; owes=lambda: int(float(sql(f"select sum(greatest(0,amount-amount_paid+amount_refunded)) from orders where phone='{phone}' and payment_tracked and shipment_status<>'cancelled'")))
    was=owes()
    def typed(amount,answer):
        go(c,'outstanding'); c.click('.head [data-act=add]'); c.fill('#f-customer_name',name); c.fill('#f-phone',phone); c.fill('#f-amount',str(amount)); c.click('dialog label:has-text("Cash")'); c.click('dialog footer .primary'); c.wait_for_timeout(700); q=c.inner_text(last) if c.locator(last+f'button[value={answer}]').count() else ''
        if q: c.click(last+f'button[value={answer}]'); c.wait_for_timeout(1400)
        for _ in range(2):
            if c.locator('dialog [data-x]').count(): c.locator('dialog [data-x]').last.click(); c.wait_for_timeout(300)
        return q
    def money():
        q=typed(700,'yes'); ok('the CRM asks whether it is for what they owe','owes ₹' in q and 'Is this ₹700' in q,q[:200]); ok('and takes it off',owes()==was-700,(was,owes()))
        q=typed(500,'no'); ok('it can stay without an order',sql(f"select count(*) from collections where phone='{phone}' and order_id is null and amount=500")=='1'); go(c,'outstanding'); ok('the list says so','came in without an order' in c.inner_text(f'#t tr:has-text("{phone}")')); c.click(f'#t tr:has-text("{phone}") td'); c.wait_for_selector('dialog.side'); ok('so does the customer','Saved without an order' in c.inner_text('dialog.side'))
        no=sql(f"select receipt_no from collections where phone='{phone}' and order_id is null and amount=500"); c.click('dialog.side [data-act=use]'); c.click(last+'footer .primary'); c.wait_for_timeout(1200); ok('and it can be put on an order later',owes()==was-1200 and sql(f"select order_id is not null from collections where receipt_no='{no}'")=='t',(was,owes()))
        t=tok('collections@demo.eps'); rid=sql(f"select id from collections where receipt_no='{no}'"); s,_=http(f'/rest/v1/collections?id=eq.{rid}',{'order_id':None},t,'PATCH'); ok('a receipt still cannot be edited',s>=400); s,_=http('/rest/v1/rpc/use_receipt',{'p_receipt':rid,'p_order':sql('select order_id from orders limit 1')},tok('orders@demo.eps')); ok('nor moved by others',s>=400)
    part('money',money)
    # ---- Old cash
    def cash():
        t=tok('collections@demo.eps'); old=(T-datetime.timedelta(days=20)).isoformat(); row=lambda m,w:{'receipt_no':'NEW','customer_name':'Old','amount':70,'mode':m,'reference':'R1','received_on':old,'created_by':w}
        s,r=http('/rest/v1/collections',row('Cash','collections@demo.eps'),t); ok('a counted day stays as it was',s>=400 and 'already counted' in str(r),r); s,r=http('/rest/v1/collections',row('UPI','collections@demo.eps'),t); ok('a bank payment found later can be added',s==201,r); s,r=http('/rest/v1/collections',row('Cash','admin@demo.eps'),tok('admin@demo.eps')); ok('an admin can add old cash',s==201,r)
        go(c,'outstanding'); c.click('.head [data-act=add]'); c.fill('#f-customer_name','Nobody Known'); c.fill('#f-amount','10'); c.fill('#f-received_on',old); c.click('dialog label:has-text("Cash")'); c.click('dialog footer .primary'); c.wait_for_timeout(500); ok('the form says it first','already counted' in c.inner_text('dialog')); c.click('dialog footer .btn:not(.primary)'); c.wait_for_timeout(300)
    part('cash',cash)
    # ---- Delivered orders of the old CRM
    def olds():
        ids=sql("select order_id from orders where not payment_tracked and status='completed' order by 1").split('\n'); 
        if len(ids)<2: sql("insert into orders(order_id,customer_name,phone,amount,status,payment_tracked) values ('ORD-20250101-0001','Old One','9811177001',8800,'completed',false),('ORD-20250101-0002','Old Two','9811177002',900,'completed',false)"); ids=sql("select order_id from orders where not payment_tracked and status='completed' order by 1").split('\n')
        go(c,'outstanding'); ok('delivered old orders are asked about','paid?' in c.inner_text('#view')); c.click('#dimbox summary'); c.click(f'#dim [data-act=dimowed][data-id="{ids[0]}"]'); c.click(last+'button[value="1"]'); c.wait_for_timeout(1300); ok('still owed: in Outstanding',sql(f"select payment_tracked,status,amount_paid from orders where order_id='{ids[0]}'")=='t|completed|0'); ok('and listed there',sql(f"select phone from orders where order_id='{ids[0]}'") in c.inner_text('#t'))
        c.click('#dimbox summary'); c.locator('#dim tbody input[type=checkbox]').first.check(); c.click('#dim button:has-text("Already paid")'); c.click(last+'button[value="1"]'); c.wait_for_timeout(1300); ok('already paid: sorted out',sql(f"select status from orders where order_id='{ids[1]}'")=='paid')
    part('olds',olds)
    # ---- Lead import with a dropped connection
    def leads():
        x=as_('admin'); go(x,'leads'); before=int(sql('select count(*) from contacts')); k=[0]
        csv='Name,Phone\n'+''.join(f'Lead {i},97{10000000+i}\n' for i in range(1200))
        def cut(r):
            if r.request.method!='POST': return r.continue_()
            k[0]+=1
            if k[0]==2: r.fetch(); return r.abort()   # saved, but the answer got lost
            if k[0]==3: return r.abort()               # not saved
            r.continue_()
        x.route('**/rest/v1/contacts*',cut); x.click('text=Import from a sheet'); x.set_input_files('dialog input',{'name':'l.csv','mimeType':'text/csv','buffer':csv.encode()}); x.wait_for_selector('dialog .strip')
        x.click('dialog .primary'); x.wait_for_timeout(2500); ok('it says how far it came','500 of 1200 leads are saved' in toast(x),toast(x)); x.click('dialog .primary'); x.wait_for_timeout(2500); x.unroute('**/rest/v1/contacts*')
        if x.locator('dialog .primary').count(): x.click('dialog .primary'); x.wait_for_timeout(2500)
        ok('1,200 leads, none twice',int(sql('select count(*) from contacts'))-before==1200,int(sql('select count(*) from contacts'))-before)
    part('leads',leads)
    # ---- An order after a part refund
    def refund():
        o=as_('orders'); t=tok('orders@demo.eps'); s,r=http('/rest/v1/orders',{'order_id':'NEW','customer_name':'Weigh Again','phone':'9811166001','receiver_phone':'9811166002','amount':1000,'origin':'Mumbai','destination':'Pune','sender_address':'A','sender_pincode':'400001','customer_state':'Maharashtra','receiver_name':'R','receiver_address':'B','receiver_state':'Maharashtra','receiver_pincode':'411001','receiver_country':'India','service_type':'Domestic Parcel','shipping_method':'Surface','boxes':1,'weight':1,'length':10,'width':10,'height':10,'item_description':'Tools','payment_method':'Cash','employee_name':'Suresh Patil','employee_id':'EMP-006'},t); no=r[0]['order_id']; rid=r[0]['id']; ct=tok('collections@demo.eps')
        http('/rest/v1/collections',{'receipt_no':'NEW','order_id':no,'customer_name':'Weigh Again','amount':1000,'mode':'Cash','received_on':T.isoformat(),'created_by':'collections@demo.eps'},ct); s,r=http('/rest/v1/rpc/give_back',{'p_order':no,'p_amount':200,'p_reason':'Lighter','p_mode':'Cash','p_reference':'','p_on':T.isoformat(),'p_request':'00000000-1111-4000-8000-000000000001'},ct); ok('200 given back',s==200,r)
        go(o,'orders/'+no); o.wait_for_selector('dialog.side'); o.evaluate("document.querySelector('dialog.side [data-act=edit]').click()"); o.wait_for_selector(last+'#f-amount'); o.fill('#f-amount','900'); o.click(last+'footer .primary'); o.wait_for_timeout(1200); ok('the amount can go up again',sql(f"select amount::int from orders where order_id='{no}'")=='900',toast(o)); s,r=http(f'/rest/v1/orders?id=eq.{rid}',{'amount':700,'amount_note':'less'},t,'PATCH'); ok('but not below what EPS holds',s>=400,r)
        s,r=http('/rest/v1/orders',{'order_id':no,'customer_name':'Copy','phone':'9811166003','receiver_phone':'9811166002','amount':10},t); ok('no second order with the same number',s>=400,r)
        f=tok('field_exec@demo.eps'); s,r=http('/rest/v1/client_registrations',{'field_exec_email':'field_exec@demo.eps','firm_name':'Self Approved','status':'approved'},f); ok('nobody approves their own client',s==201 and r[0]['status']=='submitted',r)
        s,r=http('/rest/v1/order_events',{'order_id':no,'event':'picked_up','created_by':'orders@demo.eps','created_at':'2026-01-01T00:00:00Z'},t); ok('a step is dated when it is recorded',s==201 and r[0]['created_at'][:10]!='2026-01-01',r)
    part('refund',refund)
    ok('no errors in the browser',not any(g.errs for g in pages),[g.errs for g in pages]); print(n,'checks',bad,'failed')
