import ts from 'typescript'
import path from 'node:path'

const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile)
const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd())
const root = path.resolve('src')
const files = ts.sys.readDirectory(root, ['.ts'])
const program = ts.createProgram(files, options)
const checker = program.getTypeChecker()
const physics = /^(?:@[^/]+\/)?(?:cannon(?:-es)?|rapier(?:2d|3d)?(?:-compat)?|ammo(?:\.js|js)?(?:-typed)?)(?:\/|$)/i
const forbidden = { world: ['systems', 'ui'], entities: ['systems', 'ui'], systems: ['ui'] }
const domName = node => checker.getSymbolAtLocation(node)?.declarations?.some(
  decl => /[/\\]lib\.dom(?:\.iterable)?\.d\.ts$/.test(decl.getSourceFile().fileName)
)

for (const filename of files) {
  const source = program.getSourceFile(filename)
  const owner = path.relative(root, filename).split(path.sep)[0]
  const reported = new Set()
  function error(node, message) {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
    if (reported.has(line + message)) return
    reported.add(line + message)
    console.error(`${path.relative('.', filename)}:${line + 1}: ${message}`)
    process.exitCode = 1
  }
  function inspect(node) {
    let spec
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) spec = node.moduleSpecifier
    if (ts.isExternalModuleReference(node)) spec = node.expression
    if (ts.isImportTypeNode(node)) spec = node.argument.literal
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        node.expression.getText(source) === 'require')) spec = node.arguments[0]
    if (spec && !ts.isStringLiteralLike(spec)) error(spec, 'import target must be statically auditable')
    else if (spec) {
      const id = spec.text
      if (physics.test(id)) error(spec, 'unauthorized physics module ' + id)
      const resolved = ts.resolveModuleName(id, filename, options, ts.sys).resolvedModule?.resolvedFileName
      const target = resolved || (id.startsWith('.') ? path.resolve(path.dirname(filename), id) : path.resolve(id.replace(/^@\//, 'src/').replace(/^\/src\//, 'src/')))
      const relative = path.relative(root, target)
      const other = relative.split(path.sep)[0]
      if (!relative.startsWith('..') && other !== owner &&
          (owner === 'types' || (owner === 'ui' && other !== 'types') || forbidden[owner]?.includes(other))) {
        error(spec, `${owner} may not import ${id}`)
      }
    }
    if (ts.isIdentifier(node) && owner === 'types' && domName(node) &&
        (['window', 'document', 'globalThis', 'customElements'].includes(node.text) ||
          ts.isPropertyAccessExpression(node.parent) || ts.isNewExpression(node.parent)) &&
        !ts.isTypeNode(node.parent) && !ts.isPropertySignature(node.parent)) {
      error(node, 'DOM access in types')
    }
    if (owner === 'systems') {
      let receiver, name
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        receiver = node.expression
        name = node.name?.text ?? node.argumentExpression?.text
      } else if (ts.isBindingElement(node) && ts.isVariableDeclaration(node.parent.parent)) {
        receiver = node.parent.parent.initializer
        name = (node.propertyName ?? node.name).text
      }
      if (receiver && ['createElement', 'querySelector', 'querySelectorAll'].includes(name)) {
        const member = checker.getTypeAtLocation(receiver).getProperty(name)
        if (member?.declarations?.some(decl => decl.getSourceFile().fileName.endsWith('/lib.dom.d.ts'))) {
          error(node, 'DOM access in systems: ' + name)
        }
      }
    }
    ts.forEachChild(node, inspect)
  }
  inspect(source)
}
if (!process.exitCode) console.log(`Architecture OK (${files.length} TypeScript files)`)
