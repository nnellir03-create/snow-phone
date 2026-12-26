import type {ProfileRepository} from '../business/profile-repository.ts';
import {AgentGate,type AgentLimits} from './agent-resources.ts';

// One repository per open account generation. All tabs use that host's gate.
const accounts=new WeakMap<ProfileRepository,AgentGate>();
export function accountAgents(repo:ProfileRepository,limits?:AgentLimits):AgentGate{
  let gate=accounts.get(repo);
  if(!gate){
    gate=new AgentGate(limits);
    accounts.set(repo,gate);
  }
  return gate;
}
