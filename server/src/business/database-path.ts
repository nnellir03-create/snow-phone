import {existsSync} from 'node:fs';
import {join} from 'node:path';

// Only read a legacy generation when its database name is unambiguous.
export function existingDatabase(directory:string){
  const current=join(directory,'snow-phone-business.sqlite3');
  const previous=join(directory,'nellie-business.sqlite3');
  if(existsSync(current)&&existsSync(previous))throw Error('Ambiguous generation database');
  return existsSync(previous)?previous:current;
}
