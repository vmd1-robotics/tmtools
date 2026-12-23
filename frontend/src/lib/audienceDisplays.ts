/** VEX TM's known audience-display modes. `backend/modules/integrations/
 * vex_tm/services.yaml`'s `set_audience_display` service declares `display`
 * as a required string with no enum/allowed-values list, so this is the
 * standard VEX TM display-mode set used as a reasonable default (finding
 * 3.5 in AUDIT_FINDINGS.md). */
export const AUDIENCE_DISPLAY_MODES = [
  'BLANK',
  'LOGO',
  'SCHEDULE',
  'RANKINGS',
  'RANKINGS_SKILLS',
  'MATCH_PREVIEW',
  'IN_MATCH',
  'MATCH_RESULTS',
  'SEASON',
  'SKILLS',
  'SKILLS_RANKINGS',
  'ALLIANCE_SELECTION',
  'ELIMINATION_BRACKET',
] as const;
