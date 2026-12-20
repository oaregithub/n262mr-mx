#!/usr/bin/env python3
"""migrations/0005_logbook_photos.sql: page photos for every logbook entry, engine + prop log transcriptions,
the 2022-2024 typed entry files (Joe Dale) as originals, and post-scan entries from those files."""
import json, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
q = lambda v: 'NULL' if v in (None, '') else (str(v) if isinstance(v, (int, float)) else "'" + str(v).replace("'", "''") + "'")
E = lambda f, label: {'src': '/logbook-scans/entries/' + f + '.jpg', 'label': label}
out = ["ALTER TABLE logbook ADD COLUMN scan_file TEXT;", "ALTER TABLE logbook ADD COLUMN attachments TEXT;", "ALTER TABLE photos ADD COLUMN logbook_id INTEGER;",
       "UPDATE logbook SET scan_file = '/logbook-scans/p-' || printf('%02d', scan_page) || '.jpg' WHERE scan_page IS NOT NULL;"]
# typed entry files that match entries already in the scanned airframe log: (file, date, JASC prefix)
match = [('air-filter-support','2022-04-02','7160'),('anti-splat-rudder-pedals','2022-04-02','2720'),('avionics-master','2023-05-02','3197'),
 ('avionics-upgrade','2023-09-28','3110'),('battery','2024-05-17','2571'),('406-elt-install','2024-05-16','2562'),('break-and-bearing-service','2024-02-29','3242'),
 ('break-service','2023-03-11','3240'),('circuit-breaker','2022-03-29','2434'),('dip-stick-tube','2022-04-02','7932'),('fuel-cut-off-valve','2022-04-02','7300'),
 ('fuel-drain','2023-02-18','7170'),('led-light-conversion','2023-09-09','3340'),('left-fuel-drain','2022-07-07','2800'),('mfd-repair','2023-03-04','3110'),
 ('nose-gear-aero-splat','2022-04-02','3220'),('nose-gear-tire','2022-04-02','3244'),('nose-gear-wheel-pant','2023-12-29','3220'),('oil-change-455.5','2022-05-01','1220'),
 ('oil-change-503.2','2022-10-30','7414'),('oil-change-t553.8','2023-03-11','1220'),('oil-change-t603.3','2023-06-13','1220'),('oil-change-t652.5','2023-07-22','1220'),
 ('oil-change-t705.6','2023-10-21','1220'),('oil-change-t755.4','2023-12-19','1220'),('oil-change-t805.0','2024-01-28','1220'),('oil-change-t850.6','2024-03-11','1220'),
 ('oil-change-t8897.7','2024-05-11','1220'),('rg-400-antenna-cables','2022-12-12','3452'),('sb00036-5-20-23','2023-05-20','5520'),('starter-motor','2023-08-27','8011'),
 ('taxi-and-landing-light','2022-04-02','3340'),('voltage-regulator','2022-05-21','2436'),('weight-and-balance','2023-10-03','5520'),('wheel-pants','2023-04-29','3201'),
 ('lighting-and-shade','2023-02-25','2350'),('oil-cooler-mount','2023-03-11','7921')]
for f, d, j in match:
    out.append(f"UPDATE logbook SET attachments = {q(json.dumps([E(f, 'Typed entry (original file)')]))} WHERE source='scan' AND date={q(d)} AND text LIKE {q('JASC ' + j + '%')};")
JD = 'Joseph Dale, Experimental aircraft builder'
cols = 'date,tach,hobbs,book,kind,text,signed_by,source,scan_file,attachments,uncertain,created_at'
def ins(date, tach, hobbs, book, kind, text, signed, scan=None, att=None, unc=0, src='file'):
    out.append(f"INSERT INTO logbook ({cols}) VALUES ({','.join(q(v) for v in [date, tach, hobbs, book, kind, text, signed, src, scan, json.dumps(att) if att else None, unc, '2026-12-20T00:00:00Z'])});")
# entries from typed files not in the scanned airframe log (it ends 5/17/2024)
new = [('battery-service','2024-02-05',820.6,854.8,'repair','JASC 2432. Removed cowl, removed and serviced battery. Charged and tested battery. Re-cowled airplane.'),
 ('aileron-linkage-inspect','2024-05-25',914.7,971.5,'inspection','JASC 2710. Removed inspection covers and seats. Inspected aileron linkages including all pivots and joints. Adjusted lash in stick pivot point. Found no play in joints and all fasteners secure.'),
 ('starter-and-battery','2024-07-01',942.4,1004.8,'repair','JASC 8011, 2571. Tested starting system. Found low main battery voltage and excessive current draw from starter. Removed starter and replaced with new Skytec starter P/N 149-12LS. Replaced battery and mount with Hawker micro battery for return trip home while main flight battery returned for warranty. Calculated weight and balance for Hawker battery.'),
 ('battery-re-install','2024-07-03',947.6,1010.5,'repair','JASC 2571. Removed Hawker micro battery and mount. Re-installed EarthX main flight battery and mount. Updated weight and balance.'),
 ('oil-change-t947.6','2024-07-03',947.6,1010.5,'service','JASC 1220. Warmed engine, drained oil, removed oil filter, replaced with new, torqued to 16 ft-lb and safety wired in place. Inspected filter for metal contaminants, none noticed. Filled with Phillips XC 20W50. Test ran engine, inspected for leaks. Re-cowled airplane.'),
 ('main-gear-tires-and-brakes','2024-07-16',964.3,1031.0,'repair','JASC 3210, 3242. Jacked up plane and removed main gear wheels. Inspected brake rotors and linings. Replaced main gear tubes and tires with Air-Hawk 5.00-5 tires and AeroClassic tubes. Found right linings at end of life; riveted new Cleveland linings 66-106. Installed new brake disks P/N RA164-01700. Re-packed bearings, mounted wheels and reinstalled wheel pants. Bedded in brakes.'),
 ('rudder-limit-tab','2024-07-16',964.3,1031.0,'repair','JASC 5320. Rivets loosened in rudder limit tab from wind gust forcing tail. Drilled out damaged rivets and replaced with new. Inspected tail structure and hinge assemblies. No damage found.')]
for f, d, t, h, k, txt in new:
    att = [E(f, 'Typed entry (original file)')] + ([E('main-gear-tires', 'Earlier draft of this entry (tires only)')] if f == 'main-gear-tires-and-brakes' else [])
    ins(d, t, h, 'airframe', k, txt, JD, '/logbook-scans/entries/' + f + '.jpg', att)
# engine log (Superior XP engine maintenance records), builder entries signed by the builder
EP = lambda n: f'/logbook-scans/engine-p-{n}.jpg'
B = 'Srirangam Rangan, builder (signature)'
ins('2006-11-09', None, None, 'engine', 'certification', 'Superior XP-IO-360-B1EC3, S/N 36L061024. Certified assembled and inspected IAW Superior Work Instructions EMI 001 through EMI 009; engine in condition for operation. Work Order 42198.', 'Superior Air Parts, Coppell TX', EP(3), src='scan')
ins('2007-03-08', None, None, 'engine', 'test', 'XP-IO-360-B1EC3, S/N 36L061024. Certified test run IAW Superior procedures and work instructions; determined to be in an airworthy condition.', 'Superior Air Parts, authorized signature', EP(3), src='scan')
eng = [('2008-04-05',5.0,'service','Oil changed, filter inspected, no problems observed. Filter changed.',0),
 ('2008-09-03',15,'service','Oil changed, filter inspected, no problems observed. Filter changed.',0),
 ('2008-09-25',21,'repair','Prop governor surging problem. Sent to MT Prop.',0),
 ('2008-10-05',21,'repair','Prop governor re-installed.',0),
 ('2008-11-10',24,'sb','Mags removed and sent to Quality Aircraft Accessories per magneto SB [SB number partly illegible].',1),
 ('2008-11-20',24,'repair','Mags reinstalled.',0),
 ('2009-02-03',50,'service','Oil / filter changed. Oil now ashless dispersant.',0),
 ('2009-08-02',66,'service','Oil filter changed, oil changed.',0),
 ('2009-08-02',66,'alteration','New prop installed.',0),
 ('2009-09-20',80.5,'service','Oil changed + AOA analysis. [Year overwritten; 9/20/09 written in margin.]',1),
 ('2010-10-26',108.6,'service','Oil changed + AOA analysis. [Year overwritten.]',1),
 ('2011-07-24',153.4,'service','Oil change + AOA analysis.',0),
 ('2013-01-19',181.05,'service','Oil change.',0),
 ('2014-06-06',213.07,'service','Oil change + filter + AOA analysis.',0),
 ('2016-01-02',241.0,'service','Oil change and filter change.',0),
 ('2017-03-21',269.0,'service','Oil change and filter change, AOA analysis.',0),
 ('2018-06-15',308,'service','Oil change and filter change. Plugs cleaned, gaps [checked].',0),
 ('2019-07-02',347.5,'service','Oil changed, new filter, spark plugs cleaned.',0),
 ('2020-01-15',359.0,'repair','Engine dismounted, sent to Nevada Aircraft Engines.',0),
 ('2020-03-10',359.0,'repair','Engine back from Nevada Aircraft Engines after overhaul and upgrade.',0),
 ('2020-03-10',359.0,'alteration','Oil filled. New SureFly and Slick mags.',0),
 ('2020-06-08',370.0,'repair','New starter installed ("STEC" written over a crossed-out word).',1),
 ('2020-08-15',382.01,'repair','Prop removed, grease leak, to Warner Propeller. [Next line, crossed out: "Tucson AZ, tach ..."]',0),
 ('2020-08-26',382.01,'repair','Prop reinstalled.',0),
 ('2021-09-14',412.2,'service','Oil change / filter change.',0),
 ('2021-11-01',None,'document','Oil change record moved to aircraft logbook.',0)]
WARNER = [{'src': '/logbook-scans/propdocs-p-03.jpg', 'label': 'Warner Propeller work order 14756'}, {'src': '/logbook-scans/propdocs-p-07.jpg', 'label': 'Warner invoice 39611'}, {'src': '/logbook-scans/propdocs-p-02.jpg', 'label': 'Warner release'}]
for d, t, k, txt, u in eng:
    att = WARNER if d in ('2020-08-15', '2020-08-26') else ([{'src': '/logbook-scans/propdocs-p-01.jpg', 'label': 'Prop strike note, May 2009'}] if txt == 'New prop installed.' else None)
    ins(d, t, None, 'engine', k, txt, B, EP(4), att, u, 'scan')
ins('2020-03-09', 359.8, None, 'engine', 'repair', 'Nevada Aircraft Engine LLC, WO 2278. Eng TT 359.8, TSMOH 359.9, S/N 36L061024. Engine disassembled, cleaned and inspected for a prop strike inspection. Steel parts magnafluxed and aluminum parts zyglo inspected with no discrepancies. Case modified to accept removable lifters IAW Superior Air Parts Service Letter L11-01C; flow divider overhauled by Airflow Performance. Approved for return to service.', 'Nevada Aircraft Engine LLC, FAA Repair Station N5ER485X', EP(5), src='scan')
ins('2020-03-09', 359.0, None, 'engine', 'repair', 'Nevada Aircraft Engine LLC, WO 2278, parts installed: SL16711 bearings, 8 SL75061 rod bolts, 8 SL12186 rod nuts, 8 SL13521 rod bearings, 8 SX80000 roller lifters, 8 15B26066 plungers, 8 15B21310 sockets, 8 SX72801 washers, 4 SL69603 hoses, 4 STD 1821 drain hoses, SL75439-1 gasket set, STD2246 crank bolt. Left mag is SureFly and right mag is Slick 4373. Engine run on test stand to check for leaks and operation.', 'Nevada Aircraft Engine LLC, FAA Repair Station N5ER485X', EP(5), src='scan')
ins('2022-02-19', 493.7, None, 'engine', 'inspection', 'Performed a condition inspection IAW FAR 43 Appendix D and a checklist. Compression #1 78/80, #2 78/80, #3 80/80, #4 78/80. Checked plugs and mag timing. I certify that this engine has been inspected IAW 43.13 App D and a checklist and was found to be in a condition for safe operation. [Date written 2/19/22; same tach as the 9/30/2022 airframe entry.]', 'Douglas Keck, A&P 3030362 IA', EP(6), unc=1, src='scan')
ins('2023-09-25', None, 703.4, 'engine', 'inspection', 'Performed a condition inspection IAW FAR 43 Appendix D and a checklist. Compression #1 79/80, #2 76/80, #3 76/80, #4 76/80. Checked plugs and mag timing. I certify that this engine has been inspected IAW 43.13 App D and a checklist and was found to be in a condition for safe operation. [Undated; Hobbs 703.4 matches the airframe entry dated 9/25.]', 'Douglas Keck, A&P 3030362 IA', EP(6), unc=1, src='scan')
# propeller logbook
MTD = [{'src': f'/logbook-scans/propdocs-p-{n:02d}.jpg', 'label': l} for n, l in [(12, 'MT-Propeller USA certificate of conformance'), (10, 'EASA Form 1, propeller'), (11, 'MT-Propeller USA invoice'), (4, 'Governor equipment log sheet P-860-4'), (5, 'EASA Form 1, governor'), (6, 'FAA 8130-3, governor modification'), (9, 'MT Service Letter SL 14 D'), (8, 'MT propeller care sheet')]]
ins('2009-07-20', 0, None, 'propeller', 'certification', 'MTV-12-B/183-59b, S/N 090314, TSN 0.00. Blade S/N 1) AAD-37903, 2) AAD-37904, 3) AAD-37905. Year of manufacture 2009. Assembly of new propeller IAW WO 09-278MT and overhaul manual E220. Certified assembled and inspected and determined to be in airworthy condition; return to service July 20, 2009.', 'Juergen Zahner, Chief Inspector, MT-Propeller USA, Repair Station Q4MR908Y', '/logbook-scans/prop-p-5.jpg', MTD, src='scan')
ins('2009-08-02', 66, None, 'propeller', 'alteration', 'Installation history: installed on RV-7A N262MR, S/N 72759, tach 66. Prop model MTV-12-B, blades 183-59b, hub S/N 090314; diameter 183 cm, low pitch 10, high pitch 35, TBO 1800 hr / 72 months.', '', '/logbook-scans/prop-p-4.jpg', [{'src': '/logbook-scans/prop-p-3.jpg', 'label': 'Prop logbook data page'}, {'src': '/logbook-scans/propdocs-p-01.jpg', 'label': 'Prop strike note, May 2009'}], src='scan')
(root / 'migrations/0005_logbook_photos.sql').write_text('\n'.join(out) + '\n')
print(len(out), 'statements')
