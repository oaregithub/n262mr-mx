#!/usr/bin/env python3
"""Build public/guides/condition-inspection.json from the 2026 RV Condition Inspection sheet
(Google Sheet 1lrsYSawjtSpEZPOdqTmayeemUWLtrsuRBBqTOYsH72k, 'RV Condition Inspection' tab, Nov 2026).
'prev' = the value recorded in the Nov 2026 inspection, shown for comparison.
Run: python3 tools/build_inspection_guide.py"""
import json, pathlib

SV = 'SVMM01'
R = lambda doc, label, page=None: ({'doc': doc, 'label': label, 'page': page} if page else {'doc': doc, 'label': label})
SHEET = R('SHEET', '2026 RV Condition Inspection sheet (EXP Aircraft Services checklist)')
APPD = R('APPD', '14 CFR Part 43 Appendix D (scope and detail)')

def num(key, label, prev=None, unit=''):
    f = {'key': key, 'label': label + (f' ({unit})' if unit else ''), 'type': 'number'}
    if prev is not None: f['prev'] = prev
    return f
def txt(key='reading', label='Value / reading', prev=None):
    f = {'key': key, 'label': label, 'type': 'text'}
    if prev: f['prev'] = prev
    return f

steps = []
def add(group, sid, title, body='', refs=None, record=None, caution=None, link=None):
    s = {'id': sid, 'group': group, 'title': title, 'body': body, 'refs': refs or [SHEET]}
    if record is not None: s['record'] = record
    else: s['record'] = [txt()]
    if caution: s['caution'] = caution
    if link: s['link'] = link
    steps.append(s)

# ---------------- PRE-INSPECTION ----------------
G = 'Pre-inspection'
add(G, 'pre-oplimits', 'Signed operating limitations in the aircraft',
    'Confirm the signed amended operating limitations (1 Dec 2026, item 9: 8130.2M ¶23) are in the aircraft. They allow a 65.107 LSR-I to perform the condition inspection. Without them, only the builder-repairman or an A&P may sign.',
    [R('OPLIM', 'Amended operating limitations, item 9')], [txt('reading', 'Limitations dated')],
    caution='Do not sign off unless the amended limitations are in the aircraft.')
add(G, 'pre-records', 'Review records since the last inspection',
    "Open this app's Logbook and last year's inspection report. List deferred items, open squawks and notes for this year (2026 notes: left taxi light dim, dipstick tube seal, FLYLED warranty, tail harness loose from silicone, front main seal residue to track).",
    [R('APP', 'App: Logbook, Squawks, last inspection report')], [txt('reading', 'Carry-over items')], link='#/squawks')
add(G, 'pre-sbad', 'SB / AD review: recurring and new only',
    'Open the Compliance screen. Check the sources for documents posted since the last review, add any new ones, decide applicability, and list the recurring inspections to do this time. Everything else was settled at earlier reviews and is not re-reviewed.',
    [R('APP', 'App: Compliance (Van\'s, Superior, MT, FAA ADs)')], [txt('reading', 'New documents found / recurring list')], link='#/compliance')
add(G, 'pre-parts', 'Order parts and consumables',
    'Oil filter CH48108-1, 8 qt Phillips XC 20W50, suction screen crush gasket (MS35769-21 / AN900-16 equivalent), spark plug copper gaskets (8), safety wire .032 and .041, cotter pins, brake linings if due, plus anything from carry-over items.',
    [R(SV, '72-00-15 p.2, Table 72-00-15.4 consumables', 72)], [txt('reading', 'Ordered / on hand')])
add(G, 'pre-times', 'Record tach, Hobbs and total time',
    'Note tach, Hobbs and aircraft total time for the header and the sign-off entry.',
    [SHEET], [num('tach', 'Tach', 1504.6), num('hobbs', 'Hobbs'), num('ttaf', 'Total time in service', 1683.8)])

# ---------------- PROP ----------------
G = 'Prop'
MT = R('MT', 'MT-Propeller operation & installation manual E-124 (Ed\'s Mac, N262MR_LLC/User Manuals)')
for sid, t in [('1', 'Remove spinner, inspect bulkheads for defects, cracks, loose / smoking rivets'),
               ('2', 'Inspect blades for security, nicks, cracks or other damage'),
               ('3', 'Inspect prop hub for evidence of damage, cracks or corrosion'),
               ('4', 'Check all mount hardware for defects and security'),
               ('5', 'Check attach bolts for torque / safety wire'),
               ('6a', 'Constant speed: check blades for tightness in hub'),
               ('6b', 'Remove prop, remove sludge (if required)'),
               ('6c', 'Lubricate as per manual'),
               ('6d', 'Inspect complete assembly'),
               ('7', 'Re-install spinner')]:
    add(G, 'prop-' + sid, t, refs=[SHEET, MT])

# ---------------- ENGINE ----------------
G = 'Engine'
E50 = R(SV, '05-20-00 p.1-2, 50 hour inspection', 35)
E100 = R(SV, '05-20-00 p.3-4, 100 hour / annual inspection', 37)
engine = [
    ('1', 'Remove engine cowls', [E50]),
    ('2', 'Clean engine and cowls', [E50]),
    ('4', 'Drain engine oil (warm)', [R(SV, '72-00-12 p.2, drain plug torque and safety', 66)]),
    ('5', 'Remove and inspect oil sump screen for debris (new crush gasket, +135°, safety)', [R(SV, '72-50-00 p.2, oil sump suction screen', 94), R(SV, '72-00-11 p.4, crush gasket angles', 64)]),
    ('6', 'Replace oil filter, cut open and inspect filter for debris (192-216 in-lb, safety)', [R(SV, '05-20-00 p.2, oil filter', 36), R(SV, '72-00-11 p.3, torque table', 63)]),
    ('7', 'Check oil sender unit for leaks and security', [E50]),
    ('8', 'Clean and check oil cooler for cracks and security', [E50]),
    ('9', 'Check oil cooler mountings & baffles for cracks and security', [E50]),
    ('10', 'Check dipstick tube seal', [SHEET]),
    ('11', 'Inspect fuel injector lines / nozzles for defects and security', [E50]),
    ('12', 'Check fuel system for evidence of leakage, deterioration, security', [E50]),
    ('13', 'Check fuel pump inlet/outlet fittings are tight and secure', [E50]),
    ('14', 'Check fuel lines for age, deterioration, leaks and security', [E50]),
    ('15', 'Check all oil lines for age, deterioration, leaks and security', [R(SV, '05-20-00 p.2, check oil lines', 36)]),
    ('16', 'Service / replace air filter, inspect airbox for cracks, security', [E50]),
    ('17', 'Check alternate air door and control for operation and security', [E50]),
    ('18', 'Check mags (SureFly SIM, both sides) for installation, security and oil leakage', [E100, R('SUREFLY', 'SureFly SIM manual (Ed\'s Mac, Install Manuals and Certs)')]),
    ('19', 'SureFly SIM: scheduled check / replacement if due', [R('SUREFLY', 'SureFly SIM manual: inspection schedule')]),
    ('20', 'Check fuel injection inlet screens', [E50, R('AFP', 'Airflow Performance fuel injection manual (Ed\'s Mac)')]),
    ('21L', 'Check / adjust ignition timing: LEFT', [E100]),
    ('21R', 'Check / adjust ignition timing: RIGHT', [E100]),
    ('22', 'Check ignition harness and insulators, P-leads for security', [E100]),
    ('23', 'Service or replace spark plugs: gap .016-.021 in, rotate top/bottom, new gaskets, 30-35 ft-lb; leads 80-90 in-lb', [R(SV, '05-20-00 p.3-4, spark plugs', 38)]),
    ('24', 'Check condition of alternator, belt and wiring, check belt tension', [E50]),
    ('25', 'Check condition of starter and connections', [E100]),
    ('26', 'Inspect exhaust system for leaks, mounts for security, cracks, torque', [R(SV, '05-20-00 p.2, exhaust system', 36)]),
    ('27', 'Inspect heat resistant materials (fire sleeve, heat shields)', [SHEET]),
    ('28', 'Check engine baffles and baffle attachments', [R(SV, '05-20-00 p.2, cooling system', 36)]),
    ('29', 'Check breather tube for obstructions, security', [E50]),
    ('30', 'Check crankcase for leaks, cracks, loose fasteners (2026: track front main seal residue)', [E100]),
    ('31', 'Check engine mounts for security, check firewall attachment nuts/bolts', [E100]),
    ('32', 'Check engine mount bushings for deterioration', [E100]),
    ('33', 'Check firewall seals', [SHEET]),
    ('34', 'Check throttle, mixture, prop controls for security and proper operation; attach hardware', [E50]),
    ('35', 'Check all oil inlet clamps, gaskets and inlet tube bolt torque', [SHEET]),
    ('37', 'Check battery terminals tight and clean; cables for damage, security', [SHEET]),
    ('38', 'Check pushrod shrouds (retainer clips when valve covers are off)', [SHEET]),
    ('39', 'Check engine ground cables for attachment and security', [SHEET]),
]
add(G, 'eng-3', 'Compression test (differential, /80 psi)',
    'Test as soon as possible after shutdown (warm), or note cold. Record each cylinder.',
    [R(SV, '05-20-00 p.4, differential compression check', 38)],
    [txt('hotcold', 'Hot or cold', 'Cold'), num('c1', 'Cyl 1', 73, '/80'), num('c2', 'Cyl 2', 78, '/80'), num('c3', 'Cyl 3', 77, '/80'), num('c4', 'Cyl 4', 78, '/80')])
for sid, t, refs in engine:
    add(G, 'eng-' + sid, t, refs=refs)
add(G, 'eng-36', 'Fill engine oil: type and quarts', refs=[R(SV, '72-00-15 p.1, oil grades and capacity', 71)],
    record=[txt('oil', 'Oil type', 'Phillips XC 20W50'), num('qts', 'Quarts', 6)])

# ---------------- CABIN ----------------
G = 'Cabin'
for sid, t in [('1', 'Inspect canopy track, rollers, latches, locking mechanism, operation'),
               ('2', 'Inspect canopy frame and glass for general condition'),
               ('3', 'Check seat, seat belts, attachments and bolts'),
               ('4', 'Check elevator and aileron trim operation'),
               ('5', 'Check fuel on-off valve for proper operation and marking'),
               ('6', 'Check fuel lines, pump, B-nuts for security, chafing, leaks. Remove fuel filter and clean. Check for leaks (pump on)'),
               ('7', 'Check operation of interior lighting'),
               ('8', 'Check rudder pedals, cables, tubes and pedals for cracks, security'),
               ('9', 'Check control stick, bearings, pushrods for operation and security'),
               ('10', 'Check instruments, lines, wires for proper installation and security'),
               ('11', 'Check altimeter / transponder certification date (91.411 / 91.413, 24 months)'),
               ('12', 'Check master cylinders for proper installation, leaks, security'),
               ('13', 'Check control sticks, bolts, jam nuts, torque tubes; lubricate all bearings and bushings'),
               ('14', 'Check wing spar attach bolts (main and aft spar) for proper torque'),
               ('15', 'Check flap operation, inspect flap actuator and safety')]:
    refs = [SHEET, APPD]
    if sid == '12': refs.append(R('MC4', 'MC-4 master cylinder technical manual (project files)'))
    add(G, 'cab-' + sid, t, refs=refs)

# ---------------- FUSELAGE ----------------
G = 'Fuselage & empennage'
for sid, t, extra in [('1', 'Remove all inspection panels including tail fairings', None),
               ('2', 'Check general condition of skin', None),
               ('3', 'Remove baggage compartment covers and bulkheads', None),
               ('4', 'Check wiring, hoses, etc. for damage and security', None),
               ('5', 'Check antenna wires and connections', None),
               ('6', 'Check and service ELT; note battery expiry (4/2031)', R('ELT', 'Artex ELT 345 manual (Ed\'s Mac)')),
               ('7', 'Check bulkheads and stringers for damage (2026: tail harness loose from silicone)', None),
               ('8', 'Check wing spar attach bolts (main and aft spar) for proper torque', None),
               ('9', 'Check empennage surfaces for damage', None),
               ('10', 'Check rudder hinges, horn, and attachments', None),
               ('11', 'Check vertical fin attachments', None),
               ('12', 'Check elevator hinges, horn and attachments (SB-00036 recurring, SB 14-02-05 recurring)', R('SB', 'Van\'s SB-00036, SB 14-02-05 (Compliance screen)')),
               ('13U', 'Check that elevator travel is within limits: UP', None),
               ('13D', 'Check that elevator travel is within limits: DOWN', None),
               ('14', 'Check horizontal stabilizer attachments (SB 14-01-31 recurring, SB-00134)', R('SB', 'Van\'s SB 14-01-31, SB-00134 (Compliance screen)')),
               ('15', 'Check horizontal trim for installation, security and operation', None),
               ('16', 'Check elevator autopilot servo installation bolt (GRT)', None),
               ('17', 'Re-install panels and tail fairing', None),
               ('18', 'Check cracking on weld attach to step per N 18-03-21', R('SB', 'Van\'s N 18-03-21')),
               ('19', 'Verify service bulletin compliance (Compliance screen recurring list done)', R('APP', 'App: Compliance'))]:
    add(G, 'fus-' + sid, t, refs=[SHEET, APPD] + ([extra] if extra else []), link='#/compliance' if sid == '19' else None)

# ---------------- WING ----------------
G = 'Wings'
for sid, t, extra in [('1', 'Remove inspection plates and fairings', None),
               ('2', 'Check wing skins for damage, distortion, smoking or loose rivets', None),
               ('3', 'Check aileron hinges, pushrods for operation', None),
               ('4', 'Check autopilot installation for security & proper installation', None),
               ('5', 'Check flap condition and security, lubricate hinges and bearings', None),
               ('6', 'Check wing aft spar web at the inboard aileron hinge bracket rivets (SB 16-03-28, recurring)', R('SB', 'Van\'s SB 16-03-28')),
               ('7', 'Check for leaks at fuel tank access plates, fuel level sensors', None),
               ('8', 'Check security of actuator rod and bearing at flap attach point', None),
               ('9', 'Check pitot tube and lines for damage and security', None),
               ('10', 'Check wingtips for damage and security', None),
               ('11', 'Check operation of landing and taxi lights (2026: left taxi dimmer)', None),
               ('12', 'Check operation of strobe lights', None),
               ('13', 'Check operation of position lights', None),
               ('14', 'Re-install inspection panels and fairings', None),
               ('15', 'Inspect fuel tank internally for peeling sealant (slosh) (SB 11-9-13, recurring)', R('SB', 'Van\'s SB 11-9-13')),
               ('16', 'Check condition of fuel caps, O-rings, and sump drains', None)]:
    add(G, 'wing-' + sid, t, refs=[SHEET, APPD] + ([extra] if extra else []))

# ---------------- LANDING GEAR ----------------
G = 'Landing gear'
for sid, t, rec in [('1', 'Place aircraft on jacks', None), ('2', 'Remove wheel pants and gear fairings', None),
               ('3', 'Check tires for wear and damage', None), ('4', 'Remove wheels, inspect for cracks, corrosion, general condition', None),
               ('5', 'Check tire pressures', [num('L', 'Left', 42, 'psi'), num('N', 'Nose', 48, 'psi'), num('R', 'Right', 42, 'psi')]),
               ('6', 'Check brake linings and discs for wear', None), ('7', 'Check brake lines, calipers for leaks, security and condition (SL-00047 O-rings)', None),
               ('8', 'Check wheel fairings and mounting plates for cracks; all bolts for security/torque', None),
               ('9', 'Clean and lubricate main / NLG wheel bearings and bushings', None), ('10', 'Re-install wheels, brakes', None),
               ('11', 'Check nose wheel bolts, brackets, breakout force, stop orientation (SB 14-12-22), torque per Van\'s', None),
               ('12', 'Check NLG upper retaining bolts for proper torque (mains safety wired)', None),
               ('13', 'Check brake fluid level and type', [txt('reading', 'Fluid type / level', 'MIL-H-5606, bled 2026')]),
               ('14', 'Install wheel pants and gear fairings', None), ('15', 'Remove aircraft from jacks', None)]:
    add(G, 'lg-' + sid, t, refs=[SHEET, APPD], record=rec)

# ---------------- OPERATION CHECK ----------------
G = 'Operation check'
for sid, t, rec in [('1', 'Check boost pump pressure', [num('v', 'Fuel pressure', None, 'psi')]),
               ('2', 'Check alternator output', [num('v', 'Volts', None, 'V')]),
               ('3', 'Check avionic equipment operation', None),
               ('4', 'Check oil pressure (55-95 psi normal, 20 idle)', [num('v', 'Oil pressure', None, 'psi')]),
               ('5', 'Check manifold pressure', [num('v', 'MP', None, 'inHg')]),
               ('6', 'Check propeller operation and smoothness', None),
               ('7', 'Check mag drop at 1800 RPM', [num('L', 'Left drop', 50, 'RPM'), num('R', 'Right drop', 60, 'RPM')]),
               ('8', 'Check static RPM', [num('v', 'Static RPM', None, 'RPM')]),
               ('9', 'Check idle RPM', [num('v', 'Idle RPM', 850, 'RPM')]),
               ('10', 'Check mag switch wires for grounding (P-lead check)', None),
               ('11', 'Check throttle and mixture control operation', None),
               ('12', 'Check idle mixture (rise at cut-off)', None),
               ('13', 'Leak check engine', None),
               ('14', 'Re-install engine cowls', None),
               ('15', 'Check flight control operation (aileron, elevator, rudder, trim)', None)]:
    refs = [SHEET, APPD]
    if sid == '4': refs.append(R('SVIOM01', 'Appendix B p.17, Table 5 oil pressure limits', 116))
    add(G, 'ops-' + sid, t, refs=refs, record=rec)

# ---------------- RADIO / MISC ----------------
G = 'Radio & miscellaneous'
for sid, t in [('r1', 'Radio and electronic equipment for improper installation and insecure mounting'),
               ('r2', 'Wiring and conduits for improper routing, insecure mounting and obvious defects'),
               ('r3', 'Bonding and shielding for improper installation and poor condition'),
               ('r4', 'Antennas for poor condition, insecure mounting and improper operation'),
               ('m1', 'Cabin heat: heat muff, valve, cable and SCAT for cracks, leaks (CO) and operation'),
               ('m2', 'Each installed miscellaneous item not otherwise covered (AOA, OAT probe, autopilot, lights)')]:
    add(G, 'misc-' + sid, t, refs=[APPD, SHEET])

# ---------------- PAPERWORK & SIGN-OFF ----------------
G = 'Paperwork & sign-off'
add(G, 'gen-1', 'Final check for cleanliness, tools removed, etc.', refs=[SHEET])
add(G, 'gen-2', 'Aircraft papers in order: registration, airworthiness, operating limitations, W&B and equipment list current', refs=[SHEET, R('APP', 'App: Status board (registration due item)')])
add(G, 'gen-3', 'AD review complete: propeller, engine, appliances (ELT 345, G5, GNX 375, SL30, SL40, GMA 245, SureFly)', refs=[R('APP', 'App: Compliance')], link='#/compliance')
add(G, 'gen-4', 'ELT inspection per 91.207(d): installation, battery corrosion, controls and crash sensor, sufficient signal radiated', refs=[R('CFR', '14 CFR 91.207(d)'), R('ELT', 'Artex ELT 345 manual')])
add(G, 'gen-5', "Van's / Superior / MT service bulletins: recurring ones inspected this time and recorded", refs=[R('APP', 'App: Compliance')], link='#/compliance')
add(G, 'gen-6', 'Close the job: logbook entry (Part 43 App D statement), report, Post to Duet',
    'Closing the job drafts the entry, updates Due items and makes the report. Sign the paper logbook too.',
    refs=[R('OPLIM', 'Amended operating limitations: condition inspection entry'), APPD], record=[])

guide = {
    'id': 'condition-inspection',
    'title': 'Annual condition inspection',
    'engine': 'N262MR RV-7A, Superior XP-IO-360, MT MTV-12-B. Built from the Nov 2026 inspection sheet.',
    'updatesDueItems': ['Condition inspection', "Van's service bulletin review", 'ELT inspection'],
    'logbookTemplate': 'condition-inspection', 'logbookBook': 'airframe', 'logbookKind': 'inspection',
    'overview': [
        'Pre-inspection: limitations in hand, records and carry-over items, SB/AD review (recurring and new only), parts, times.',
        'Inspect by group: prop, engine, cabin, fuselage and empennage, wings, landing gear. Each item has a reading box and last year\'s value where there was one.',
        'Operation check and run-up after reassembly.',
        'Paperwork and sign-off: ELT 91.207(d), papers, close the job for the logbook entry and report.'
    ],
    'docs': {
        'SHEET': {'title': 'RV Condition Inspection sheet (2026), EXP Aircraft Services checklist'},
        'APPD': {'title': '14 CFR Part 43 Appendix D'},
        'OPLIM': {'title': 'N262MR operating limitations (amended 1 Dec 2026)'},
        'APP': {'title': 'This app'},
        'CFR': {'title': '14 CFR'},
        'SB': {'title': "Van's service information"},
        'MT': {'title': 'MT-Propeller manual E-124'},
        'SUREFLY': {'title': 'SureFly SIM manual'},
        'AFP': {'title': 'Airflow Performance fuel injection manual'},
        'ELT': {'title': 'Artex ELT 345 manual'},
        'MC4': {'title': 'MC-4 master cylinder technical manual'},
        'SVMM01': {'title': 'Superior O-360 & IO-360 Maintenance Manual SVMM01 Rev B (Feb 2007)', 'file': '/manuals/SVMM01.pdf'},
        'SVIOM01': {'title': 'Superior O-360 & IO-360 Installation & Operation Manual SVIOM01', 'file': '/manuals/SVIOM01.pdf'}
    },
    'parts': [
        'Oil filter CH48108-1; 8 qt Phillips XC 20W50',
        'Suction screen crush gasket; 8 spark plug copper gaskets',
        'Safety wire .032/.041, cotter pins, brake linings if due',
        'Anything from carry-over squawks'
    ],
    'steps': steps,
}
out = pathlib.Path(__file__).resolve().parent.parent / 'public/guides/condition-inspection.json'
out.write_text(json.dumps(guide, indent=1))
print(len(steps), 'steps ->', out)
pages = sorted({(r['doc'], r['page']) for s in steps for r in s['refs'] if r.get('page')})
print('cited pages:', pages)
