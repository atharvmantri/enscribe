// A refusal: what Enscribe will not do, said so that the author can act (principles.md, "A refusal is one line;
// a fault says it is one"; #918).
//
// A command that stops on a Refusal prints its message as one line. Any other error that stops it is a fault
// inside Enscribe, and the command says so in a second line. So a throw is a Refusal only where a document or a
// command can reach it (a file that is not XML, a flag with no value); a check that only a fault can fail stays a
// plain Error. The command's own CliError, the export's ExportRefusal and the Pandoc errors extend this one kind.
// It lives in the engine's core so that the engine, the importers and the command all reach it.
export class Refusal extends Error {}
