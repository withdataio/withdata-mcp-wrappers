# @withdata/mongotodb-mcp

MCP stdio wrapper for **Withdata MongoToDB**. It is a thin proxy: it finds the locally installed `MongoToDBCmd` application console executable and starts `MongoToDBCmd mcp`, forwarding the MCP protocol over stdio.

No tools are duplicated in this package. `tools/list`, tool schemas and results all come from the installed `MongoToDB` app, so the wrapper stays in sync with the application.

## Requirements

- Node.js 18 or newer (only for the `npx` wrapper method)
- **Withdata MongoToDB** installed locally with its console executable `MongoToDBCmd`

## Install the application

- Product page: https://www.withdata.com/mongo-to-db/
- Download page: https://www.withdata.com/mongo-to-db/download.html
- Portable package page: https://www.withdata.com/mongo-to-db/portable.html

Portable one-line install:

**Windows (PowerShell):**
```powershell
iwr -useb https://www.withdata.com/mongo-to-db/install.ps1 | iex
```

**Linux / macOS:**
```sh
curl -fsSL https://www.withdata.com/mongo-to-db/install.txt | sh
```

After installing, verify that the console executable is available:

```sh
MongoToDBCmd --version
```

## MCP client configuration

Use **one** of the two options below. Do not register both the built-in server and the npx wrapper for the same application in one client — both expose the same tools and would duplicate them.

### Option A — built-in MCP (no Node required)

```json
{
  "mcpServers": {
    "mongotodb": {
      "command": "MongoToDBCmd",
      "args": ["mcp"]
    }
  }
}
```

### Option B — npx wrapper

```json
{
  "mcpServers": {
    "mongotodb": {
      "command": "npx",
      "args": ["-y", "@withdata/mongotodb-mcp"]
    }
  }
}
```

## How it works

1. Resolves `MongoToDBCmd` from `WITHDATA_MONGOTODB_BIN`, `PATH`, and the common Windows, Linux and macOS install locations.
2. Starts `MongoToDBCmd mcp` without going through a shell.
3. Forwards stdin/stdout/stderr directly and passes the child exit code back unchanged.
4. If the application is not installed, prints installation instructions to stderr. In an MCP client it exposes a single diagnostic `version` tool whose call returns `isError: true` with the installation instructions.

The wrapper does not upload files or make network requests. Business operations are executed by the locally installed `MongoToDB` application.

## Custom install path

If `MongoToDBCmd` is not on `PATH` or in a standard install directory, set:

Linux / macOS:

```sh
WITHDATA_MONGOTODB_BIN=/full/path/to/MongoToDBCmd
```

Windows PowerShell:

```powershell
$env:WITHDATA_MONGOTODB_BIN = "C:\full\path\to\MongoToDBCmd.exe"
```

## Troubleshooting

- **`MongoToDBCmd was not found`**: install the application first, or set `WITHDATA_MONGOTODB_BIN`.
- **Client starts but tools are missing**: check the MCP client's server logs; make sure `MongoToDBCmd mcp` works directly in a terminal.
- **Duplicate tools**: remove one of the two MCP entries (built-in vs npx wrapper) for this app.
- **Corporate proxy / offline machine**: the npx wrapper itself is downloaded from npm; after installation the actual work happens locally.

## License

MIT for this wrapper. Withdata MongoToDB is commercial software with its own license/trial terms.
