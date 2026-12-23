$ErrorActionPreference = 'Stop'
$url = 'https://ahjfdswfafiborxplndr.supabase.co'
$config = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'js/config.js') -Raw -Encoding UTF8
$keyMatch = [regex]::Match($config, "key:\s*'([^']+)'")
if (-not $keyMatch.Success) { throw 'Не удалось прочитать ключ приложения.' }
$key = $keyMatch.Groups[1].Value
$tokenFile = Join-Path $PSScriptRoot '.justclean-session'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$stage = 'ввод данных'

try {
    $email = Read-Host 'Email для входа в JustClean'
    $password = Read-Host 'Пароль' -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
    try {
        $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
        $body = @{ email = $email; password = $plain } | ConvertTo-Json -Compress
        $stage = 'вход в учётную запись'
        $session = Invoke-RestMethod -Method Post -Uri "$url/auth/v1/token?grant_type=password" -Headers @{ apikey = $key; Authorization = "Bearer $key" } -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($body))
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
        $plain = $null
        $body = $null
    }
    $headers = @{ apikey = $key; Authorization = "Bearer $($session.access_token)" }
    $stage = 'проверка прав'
    $role = Invoke-RestMethod -Method Post -Uri "$url/rest/v1/rpc/cl_role" -Headers $headers -ContentType 'application/json' -Body '{}'
    if ($role -ne 'editor') { throw 'Учётной записи нужны права редактора.' }
    $stage = 'проверка чтения операций'
    $operations = @(Invoke-RestMethod -Method Get -Uri "$url/rest/v1/cl_operations?select=id&limit=1" -Headers $headers)
    $stage = 'сохранение защищённой сессии'
    $encrypted = ConvertTo-SecureString $session.refresh_token -AsPlainText -Force | ConvertFrom-SecureString
    Set-Content -LiteralPath $tokenFile -Value $encrypted -Encoding ASCII
    Write-Host 'Подключение выполнено. Права редактора и чтение операций проверены.' -ForegroundColor Green
} catch {
    Write-Host "Подключение не выполнено. Этап: $stage." -ForegroundColor Red
    if ($_.Exception.Response) {
        Write-Host "Код ответа сервера: $([int]$_.Exception.Response.StatusCode)" -ForegroundColor Red
        try {
            $errorResponse = $_.ErrorDetails.Message | ConvertFrom-Json
            $code = $errorResponse.error_code
            if ($code -match '^[a-z_]{1,60}$') { Write-Host "Код ошибки: $code" -ForegroundColor Red }
            if ($errorResponse.message -eq 'Invalid API key') { Write-Host 'Причина: сервер отклонил ключ приложения.' -ForegroundColor Red }
        } catch { }
    } elseif ($stage -eq 'проверка прав' -and $_.Exception.Message -eq 'Учётной записи нужны права редактора.') {
        Write-Host 'Учётной записи нужны права редактора.' -ForegroundColor Red
    } else {
        Write-Host "Тип ошибки: $($_.Exception.GetType().Name)" -ForegroundColor Red
    }
    Write-Host 'Сообщите этап и код или тип ошибки.'
} finally {
    $session = $null
    $headers = $null
    Read-Host 'Нажмите Enter, чтобы закрыть окно'
}
