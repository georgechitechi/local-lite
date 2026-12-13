export default {
  /** Tables hidden from the Data Browser table selector. */
  excludedDataBrowserTables: ['audit_logs'],

  /** Columns hidden from the Data Browser table view (supports `*` wildcards). */
  excludedDataBrowserColumns: ['*_id'],

  /** Data Browser row mutation permissions (enforced in both UI and server API). */
  allowDataBrowserCreate: false,
  allowDataBrowserEdit: true,
  allowDataBrowserDelete: true,

  /** Default rows per page in the Data Browser. */
  defaultDataBrowserPageSize: 25,

  /** Max referenced rows fetched for `*_id` foreign-key dropdowns. */
  foreignKeyOptionLimit: 200,

  /** Backup import / restore & deletion toggles (enforced in both UI and server API). */
  enableBackupImport: true,
  enableBackupDelete: true,

  /** Runtime environment variable editor & file storage mutation toggles. */
  enableEnvEditor: true,
  enableStorageUpload: true,
};
