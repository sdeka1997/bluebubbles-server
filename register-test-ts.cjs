const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = function(module, filename) {
    const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true,
        experimentalDecorators: true, emitDecoratorMetadata: true
    }, fileName: filename }).outputText;
    module._compile(output, filename);
};
