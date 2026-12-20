-- Ed checked the logs 2026-12-20: both Keck "9/25" condition inspection entries (Hobbs 703.4) are 9/25/2023; the "23" is written small.
UPDATE logbook SET date='2023-09-25', uncertain=0,
  text=replace(text, ' (Year not written. 2023 inferred: Hobbs 703.4 fits just before the 9/28/2023 Hobbs 705.7; the tach figure does not fit any year. Confirm.)', ' [Date 9/25/2023 confirmed by Ed from the logbook, 12/20/2026; the year is written small.]')
WHERE book='airframe' AND hobbs=703.4 AND date='2023-09-25';
UPDATE logbook SET date='2023-09-25', uncertain=0,
  text=replace(text, ' [Undated; Hobbs 703.4 matches the airframe entry dated 9/25.]', ' [Date 9/25/2023 confirmed by Ed from the logbook, 12/20/2026; the year is written small.]')
WHERE book='engine' AND hobbs=703.4 AND date='2023-09-25';
