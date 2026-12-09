export function classifyAutonomousCommand(text:unknown):'BRIEF'|'MISSIONS'|'OPPORTUNITIES'|'FAILURES'|'USAGE'|null;
export function autonomousCommandReply(text:unknown,summary:{brief:string;missions:string;opportunities:string;failures:string;usage:string}):string;
export function localRecognitionAvailable(Recognition:unknown):Promise<boolean>;
export function listenLocalCommand(Recognition:unknown,onReady?:()=>boolean):Promise<string|null>;
