import {socialMigration} from './social-schema.ts';

export const toolSettings=`FROM app_records WHERE domain='remaining-app' AND id='settings'
  AND deleted=0 AND json_type(payload,'$.behavior4')='true'`;

const parent=(name:string,extra='')=>`CREATE TABLE ${name} (
  id TEXT PRIMARY KEY, role_id TEXT, role_kind TEXT NOT NULL DEFAULT 'char' CHECK(role_kind='char'),
  ordinal INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
  payload TEXT NOT NULL CHECK(json_valid(payload)), ${extra}
  FOREIGN KEY(role_kind,role_id) REFERENCES profiles(kind,id)
) STRICT;
CREATE INDEX apps_${name}_role ON ${name}(role_id,deleted,ordinal,id);`;
const child=(name:string,owner:string,extra='')=>`CREATE TABLE ${name} (
  owner_id TEXT NOT NULL REFERENCES ${owner}(id), ordinal INTEGER NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)), ${extra}
  PRIMARY KEY(owner_id,ordinal)
) STRICT;`;

const appDDL=socialMigration.slice(socialMigration.indexOf('ALTER TABLE app_records RENAME'))
  .replaceAll('e24_app_records_before','e26_app_records_before')
  .replaceAll('legacy_id,payload,domain)','legacy_id,payload,domain,source_message_id)')
  .replace('legacy_id,payload,domain FROM','legacy_id,payload,domain,source_message_id FROM')
  .replace("'forum-meta','reel-save')),","'forum-meta','reel-save','remaining-app')),")
  .replace("'forum-meta','reel-save') AND role_id IS NULL","'forum-meta','reel-save','remaining-app') AND role_id IS NULL");

export const appsMigration=`
ALTER TABLE imports ADD COLUMN apps_summary TEXT CHECK(apps_summary IS NULL OR json_valid(apps_summary));
${parent('shared_playlists')}
${child('playlist_entries','shared_playlists')}
${parent('notes')}
${parent('worldbooks')}
${child('worldbook_entries','worldbooks')}
${child('worldbook_roles','worldbooks',`role_id TEXT NOT NULL, role_kind TEXT NOT NULL DEFAULT 'char' CHECK(role_kind='char'),
  FOREIGN KEY(role_kind,role_id) REFERENCES profiles(kind,id),`)}
${parent('orders',"domain TEXT NOT NULL CHECK(domain IN ('shopping','takeout')) ,")}
${child('order_lines','orders')}
${parent('wallets')}
${child('wallet_ledger','wallets','id TEXT NOT NULL,cents INTEGER NOT NULL,UNIQUE(owner_id,id),')}
${appDDL}
`;
