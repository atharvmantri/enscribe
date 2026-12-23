// Loaded with `node --require` before the command: says on standard error each time a module asks for Node's own
// `punycode`, the module whose load makes Node 22 before 22.14 print its two warning lines (#738).
const Module = require('node:module');
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'punycode' || request === 'node:punycode') process.stderr.write(`PUNYCODE asked for by ${rest[0]?.filename ?? '?'}\n`);
  return load.call(this, request, ...rest);
};
// An ES module's `import 'punycode'` does not pass through Module._load; Node's own list of the modules it loaded holds
// every way in.
process.on('exit', () => {
  if (process.moduleLoadList.includes('NativeModule punycode')) process.stderr.write('PUNYCODE was loaded\n');
});
