export const pluginTables=['account_plugins','role_plugin_grants'];
export const pluginSchemaSQL=`
  CREATE TABLE IF NOT EXISTS account_plugins(
    id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL UNIQUE,
    enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
    payload TEXT NOT NULL CHECK(json_valid(payload))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS role_plugin_grants(
    role TEXT NOT NULL, plugin TEXT NOT NULL REFERENCES account_plugins(id),
    nonce TEXT NOT NULL, PRIMARY KEY(role,plugin)
  ) STRICT;
`;
