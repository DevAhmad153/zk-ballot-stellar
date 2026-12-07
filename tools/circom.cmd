@echo off
rem Windows shim so CAATINGA_CIRCOM can point at a runnable command.
rem Caatinga 3.14.1 rebuilds PATH for subprocesses on Windows and can drop the
rem Node.js directory, so prefer the node binary npm/npx exported to us.
set "CTG_NODE=node"
if defined npm_node_execpath set "CTG_NODE=%npm_node_execpath%"
"%CTG_NODE%" "%~dp0circom-wasm.cjs" %*
