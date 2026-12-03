$ErrorActionPreference = 'Stop'
$url = 'https://ahjfdswfafiborxplndr.supabase.co'
$key = 'sb_publishable_BKIZ4v0B' + 'EBDZdu7glMh3pw_hVTFSSrH'
$tokenFile = Join-Path $PSScriptRoot '.justclean-session'

try {
    $email = Read-Host 'Email для входа в JustClean'
    $password = Read-Host 'Пароль' -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
    try {
        $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
        $body = @{ email = $email; password = $plain } | ConvertTo-Json -Compress
        $session = Invoke-RestMethod -Method Post -Uri "$url/auth/v1/token?grant_type=password" -Headers @{ apikey = $key } -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($body))
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
        $plain = $null
        $body = $null
    }
    $headers = @{ apikey = $key; Authorization = "Bearer $($session.access_token)" }
    $role = Invoke-RestMethod -Method Post -Uri "$url/rest/v1/rpc/cl_role" -Headers $headers -ContentType 'application/json' -Body '{}'
    if ($role -ne 'editor') { throw 'Учётной записи нужны права редактора.' }
    $operations = @(Invoke-RestMethod -Method Get -Uri "$url/rest/v1/cl_operations?select=id&limit=1" -Headers $headers)
    $encrypted = ConvertTo-SecureString $session.refresh_token -AsPlainText -Force | ConvertFrom-SecureString
    Set-Content -LiteralPath $tokenFile -Value $encrypted -Encoding ASCII
    Write-Host 'Подключение выполнено. Права редактора и чтение операций проверены.' -ForegroundColor Green
} catch {
    Write-Host 'Подключение не выполнено. Проверьте email, пароль и доступ к сети. Если ошибка повторится, сообщите мне.' -ForegroundColor Red
} finally {
    $session = $null
    $headers = $null
    Read-Host 'Нажмите Enter, чтобы закрыть окно'
}
