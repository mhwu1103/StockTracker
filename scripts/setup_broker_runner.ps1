<#
在這台電腦裝一個只跑「券商分點」的 GitHub self-hosted runner（標籤 broker）。

為什麼要在自己電腦跑：證交所的分點日報從 GitHub 的 runner 送出驗證碼一律判錯（2026-12-19 實測，
海外 IP），櫃買要有視窗的瀏覽器才過得了 Turnstile。見 scripts/fetch_broker.py 與 .github/workflows/broker.yml。

會做的事（要先 gh auth login，帳號要是 repo 的管理者）：
  1. 在 $HOME\broker-venv 建 Python 環境，裝 requests、ddddocr、playwright（瀏覽器用本機的 Edge）
  2. 下載 GitHub 官方 actions runner 到 C:\actions-runner-broker，用一次性 token 註冊，標籤 broker
  3. runner 的 .env 寫 BROKER_PY、BROKER_DIR（原始明細存這裡，預設 C:\Workspace\StockTracker-archive\broker）
  4. 登入 Windows 時自動在背景啟動 runner（排程工作 StockTracker-broker-runner）。
     不用 Windows 服務：服務跑在沒有桌面的工作階段，櫃買要的有視窗瀏覽器開不起來。
  5. 把 repo 的「外部貢獻者的 PR 要先核准才跑 workflow」設成所有外部貢獻者：
     公開 repo 上掛 self-hosted runner，陌生人的 PR 不能直接在這台電腦上執行程式。

    powershell -ExecutionPolicy Bypass -File scripts\setup_broker_runner.ps1
    powershell -ExecutionPolicy Bypass -File scripts\setup_broker_runner.ps1 -Uninstall
#>
param(
  [switch]$Uninstall,
  [string]$RunnerDir = 'C:\actions-runner-broker',
  [string]$Venv = (Join-Path $HOME 'broker-venv'),
  [string]$DataDir = 'C:\Workspace\StockTracker-archive\broker'
)
$ErrorActionPreference = 'Stop'
$task = 'StockTracker-broker-runner'
$repo = gh repo view --json nameWithOwner -q .nameWithOwner
if (-not $repo) { throw '找不到 repo：請在 StockTracker 資料夾裡執行，並先 gh auth login' }

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  Get-Process Runner.Listener -ErrorAction SilentlyContinue | Stop-Process -Force
  if (Test-Path "$RunnerDir\config.cmd") {
    $tok = gh api -X POST "repos/$repo/actions/runners/remove-token" -q .token
    & "$RunnerDir\config.cmd" remove --token $tok
  }
  Write-Host "已移除 runner 與排程工作；$RunnerDir、$Venv 與資料 $DataDir 留著，要刪自己刪"
  exit 0
}

# 1. Python 環境（版本鎖成 2026-12 在這台電腦驗證碼辨識有效的組合）
if (-not (Test-Path "$Venv\Scripts\python.exe")) { python -m venv $Venv }
& "$Venv\Scripts\python.exe" -m pip install -q --upgrade pip
& "$Venv\Scripts\python.exe" -m pip install -q requests ddddocr==1.6.1 onnxruntime==1.23.2 pillow==12.3.0 numpy==2.2.6 playwright
New-Item -ItemType Directory -Force $DataDir | Out-Null

# 2. runner 本體
if (-not (Test-Path "$RunnerDir\config.cmd")) {
  New-Item -ItemType Directory -Force $RunnerDir | Out-Null
  $asset = gh api repos/actions/runner/releases/latest -q '.assets[] | select(.name | test("^actions-runner-win-x64-[0-9.]+\\.zip$")) | .browser_download_url'
  $zip = Join-Path $env:TEMP 'actions-runner-broker.zip'
  Invoke-WebRequest $asset -OutFile $zip
  Expand-Archive $zip -DestinationPath $RunnerDir -Force
  Remove-Item $zip
}
$token = gh api -X POST "repos/$repo/actions/runners/registration-token" -q .token
& "$RunnerDir\config.cmd" --unattended --url "https://github.com/$repo" --token $token `
  --name "$env:COMPUTERNAME-broker" --labels broker --work _work --replace
if ($LASTEXITCODE) { throw "runner 註冊失敗（$LASTEXITCODE）" }

# 3. runner 啟動時讀這個檔當環境變數
@("BROKER_PY=$Venv\Scripts\python.exe", "BROKER_DIR=$DataDir", "PYTHONIOENCODING=utf-8") |
  Set-Content -Encoding ascii "$RunnerDir\.env"

# 4. 登入時在背景啟動
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -WindowStyle Hidden -Command `"Set-Location '$RunnerDir'; & '.\run.cmd'`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $task

# 5. 公開 repo 的保護
gh api -X PUT "repos/$repo/actions/permissions/fork-pr-contributor-approval" -f approval_policy=all_external_contributors | Out-Null

Start-Sleep 10
gh api "repos/$repo/actions/runners" -q '.runners[] | "\(.name) \(.status) \([.labels[].name] | join(","))"'
Write-Host "裝好了。之後每日更新成功就會在這台電腦抓分點；手動試：gh workflow run broker.yml -f market=tpex"
