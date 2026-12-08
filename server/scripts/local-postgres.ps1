# Creates the local PostgreSQL databases for CRM 3.0 and the server/.env.pg file that points at them.
#   harbor_crm       the app on your computer (npm run dev:pg)
#   harbor_crm_test  the tests (npm test); emptied on every run
# Asks for the postgres password once. The password goes only into server/.env.pg, which git ignores.
# Safe to run again: existing databases are kept.
param(
  [string]$PsqlPath = 'D:\PgSql\bin\psql.exe',
  [string]$PgHost = 'localhost',
  [int]$Port = 5432,
  [string]$User = 'postgres'
)
$ErrorActionPreference = 'Stop'

if (-not (Test-Path $PsqlPath)) { throw "psql not found at $PsqlPath. Pass -PsqlPath with the path to psql.exe." }
$envFile = Join-Path (Split-Path $PSScriptRoot -Parent) '.env.pg'

$secure = Read-Host "Password for PostgreSQL user '$User'" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
}

$env:PGPASSWORD = $plain
try {
  foreach ($name in @('harbor_crm', 'harbor_crm_test')) {
    $found = & $PsqlPath -h $PgHost -p $Port -U $User -d postgres -w -At -c "SELECT 1 FROM pg_database WHERE datname = '$name'"
    if ($LASTEXITCODE -ne 0) { throw 'Could not sign in to PostgreSQL. Check the password and that the service is running.' }
    if ("$found".Trim() -eq '1') {
      Write-Host "$name already exists, kept."
    } else {
      & $PsqlPath -h $PgHost -p $Port -U $User -d postgres -w -q -c "CREATE DATABASE $name"
      if ($LASTEXITCODE -ne 0) { throw "Could not create $name." }
      Write-Host "$name created."
    }
  }
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

$pw = [Uri]::EscapeDataString($plain)
$base = "postgresql://${User}:$pw@${PgHost}:$Port"
$text = "# Local PostgreSQL for CRM 3.0 (made by scripts/local-postgres.ps1). Never commit this file.`n" +
  "DATABASE_URL=$base/harbor_crm`n" +
  "TEST_DATABASE_URL=$base/harbor_crm_test`n"
# UTF-8 without a byte-order mark: Node's --env-file would read a BOM as part of the first name.
[IO.File]::WriteAllText($envFile, $text, (New-Object Text.UTF8Encoding($false)))
$plain = $null; $pw = $null; $base = $null; $text = $null
Write-Host "Wrote $envFile"
Write-Host 'Next: npm run dev:pg starts the app on harbor_crm; npm test also checks harbor_crm_test.'
