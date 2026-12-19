# 從本機觸發每日排程（daily.yml）。
#
# GitHub 的 schedule 常晚好幾個小時；workflow_dispatch 幾乎馬上開跑。用 Windows 工作排程器
# 每個平日台灣 16:45 跑這支，電腦沒開就由 daily.yml 多排的那幾個 cron 接手。
# 今天的資料已經在 main 上的話，daily.yml 的 gate 會自己跳過，多觸發也不會重跑。
#
# 註冊（一次就好，在 PowerShell 執行）：
#   $a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File "C:\Workspace\StockTracker\scripts\trigger_daily.ps1"'
#   $t = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At 16:45
#   Register-ScheduledTask -TaskName 'StockTracker 每日排程' -Action $a -Trigger $t
# 取消：Unregister-ScheduledTask -TaskName 'StockTracker 每日排程' -Confirm:$false
#
# 需要 gh 已經登入（gh auth status）。

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$log = Join-Path $env:TEMP 'stocktracker-trigger.log'
$stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
try {
    gh workflow run daily.yml --ref main
    if ($LASTEXITCODE -ne 0) { throw "gh 結束碼 $LASTEXITCODE" }
    Add-Content -Path $log -Value "$stamp 已觸發 daily.yml" -Encoding utf8
} catch {
    Add-Content -Path $log -Value "$stamp 觸發失敗：$_" -Encoding utf8
    exit 1
}
