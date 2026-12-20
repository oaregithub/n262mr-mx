-- Keep the airframe "9/25" entry flagged until Ed confirms it separately (his 9/25/23 check was the engine log entry).
UPDATE logbook SET uncertain=1,
  text=replace(text, ' [Date 9/25/2023 confirmed by Ed from the logbook, 12/20/2026; the year is written small.]', ' (Year not written. 2023 inferred: Hobbs 703.4 matches the engine-log entry Ed confirmed as 9/25/2023. Confirm.)')
WHERE book='airframe' AND hobbs=703.4;
