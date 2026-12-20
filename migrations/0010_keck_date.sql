-- Ed checked the engine log 2026-12-20: Keck's condition inspection is 9/30/2022 (not 2/19/22).
UPDATE logbook SET date='2022-09-30', uncertain=0,
  text=replace(text, ' [Date written 2/19/22; same tach as the 9/30/2022 airframe entry.]', ' [Date confirmed 9/30/2022 by Ed from the engine log, 12/20/2026.]')
WHERE book='engine' AND date='2022-02-19' AND tach=493.7;
