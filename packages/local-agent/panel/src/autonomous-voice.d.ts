export function classifyAutonomousCommand(text:unknown):'BRIEF'|'MISSIONS'|'OPPORTUNITIES'|'FAILURES'|'USAGE'|null;
export function autonomousCommandReply(text:unknown,summary:{brief:string;missions:string;opportunities:string;failures:string;usage:string}):string;
export function localRecognitionAvailable(Recognition:unknown):Promise<boolean>;
export type LocalVoiceStatus='READY'|'UNSUPPORTED'|'PROBE_TIMEOUT'|'LANGUAGE_UNAVAILABLE'|'UNAVAILABLE'|'PROBE_FAILED'|'CANCELLED'|'CAPTURE_TIMEOUT'|'RESULT'|'NO_SPEECH'|'PERMISSION_DENIED'|'MICROPHONE_UNAVAILABLE'|'CAPTURE_FAILED'|'LISTENING';
export function localRecognitionProbe(Recognition:unknown):Promise<LocalVoiceStatus>;
export function listenLocalCommand(Recognition:unknown,onReady?:()=>boolean,onStatus?:(status:LocalVoiceStatus)=>void):Promise<string|null>;
