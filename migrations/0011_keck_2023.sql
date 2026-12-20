-- Ed checked the engine log 2026-12-20: the undated Keck engine condition inspection (Hobbs 703.4) is 9/25/2023; the "23" is written small.
UPDATE logbook SET date='2023-09-25', uncertain=0,
  text=replace(text, ' [Undated; Hobbs 703.4 matches the airframe entry dated 9/25.]', ' [Date 9/25/2023 confirmed by Ed from the engine log, 12/20/2026; the year is written small.]')
WHERE book='engine' AND hobbs=703.4 AND date='2023-09-25';
