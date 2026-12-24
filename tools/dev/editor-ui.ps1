#requires -Version 7
<#
.SYNOPSIS
    新编辑器外壳（src\KeyMouse.EditorUI）的日常命令：装依赖、起开发窗口、编译前端或 Tauri exe、类型检查。

.DESCRIPTION
    Tauri 的第一次构建有三处环境坑，这个脚本把它们收在一处，免得每人踩一遍：

      1. npm 源直连不稳        → 装依赖时走 npmmirror（--Registry 可改）
      2. cargo 的镜像源校验证书吊销列表失败（CRYPT_E_REVOCATION_OFFLINE）
                               → 编译前把 CARGO_HTTP_CHECK_REVOKE 置 false
      3. vite 的 watcher 会去盯 Rust 的 target/ 并把 dev 服务器带崩
                               → vite.config.ts 里已经排除了 src-tauri

    日志落在 artifacts\tests\editor-ui\，一次一行，不覆盖。

.PARAMETER Verb
    setup    只装依赖（pnpm install）
    dev      起开发窗口（vite + cargo run）
    build    只打前端产物（src\KeyMouse.EditorUI\dist\）
    package  编译完整 Tauri exe（src-tauri\target\release\KeyMouse.Editor.exe）
    check    svelte-check 类型与模板检查
    test     前端单测（vitest）与外壳单测（cargo test）
    icons    从工作台共用的 src\assets\keymouse.svg 重新生成桌面图标
    clean    删 node_modules 与 src-tauri\target

.PARAMETER Registry
    装依赖用的 npm 源，默认 https://registry.npmmirror.com

.EXAMPLE
    pwsh tools\dev\editor-ui.ps1 dev
    pwsh tools\dev\editor-ui.ps1 setup -Registry https://registry.npmjs.org
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet('setup', 'dev', 'build', 'package', 'check', 'test', 'icons', 'clean')]
    [string]$Verb = 'dev',

    [string]$Registry = 'https://registry.npmmirror.com'
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$app = Join-Path $root 'src\KeyMouse.EditorUI'
$logs = Join-Path $root 'artifacts\tests\editor-ui'

if (-not (Test-Path $app)) {
    throw "找不到 Tauri 编辑器项目：$app"
}

New-Item -ItemType Directory -Force -Path $logs | Out-Null

function Invoke-Step {
    param([string]$Name, [scriptblock]$Body)
    $stamp = Get-Date -Format 'HH:mm:ss'
    Write-Host ("[{0}] {1}" -f $stamp, $Name) -ForegroundColor Cyan
    $started = Get-Date
    & $Body
    if ($LASTEXITCODE -ne 0 -and $null -ne $LASTEXITCODE) {
        throw "$Name 失败（退出码 $LASTEXITCODE）"
    }
    $elapsed = [int]((Get-Date) - $started).TotalSeconds
    Write-Host ("[{0}] {1} 完成，{2}s" -f (Get-Date -Format 'HH:mm:ss'), $Name, $elapsed) -ForegroundColor DarkGray
}

Push-Location $app
try {
    switch ($Verb) {
        'setup' {
            Invoke-Step '装依赖（pnpm install）' {
                pnpm install --registry $Registry --fetch-retries 5 --fetch-retry-maxtimeout 120000
            }
        }

        'dev' {
            # cargo 走的是本机 ~/.cargo/config.toml 里的镜像；不关吊销检查会一直 SSL 报错。
            $env:CARGO_HTTP_CHECK_REVOKE = 'false'
            $env:CARGO_NET_RETRY = '5'
            $env:CARGO_HTTP_TIMEOUT = '120'
            $log = Join-Path $logs ("dev-{0}.log" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
            Write-Host "开发窗口：日志写到 $log" -ForegroundColor DarkGray
            Write-Host "关掉窗口后 Ctrl+C 结束；只改前端时不需要重启这个命令。" -ForegroundColor DarkGray
            # Vite and the native shell must always select the same port, even with another dev session open.
            $port = 5183
            $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $port)
            try { $listener.Start() }
            catch [Net.Sockets.SocketException] {
                $listener.Stop()
                $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
                $listener.Start()
                $port = $listener.LocalEndpoint.Port
            }
            finally { $listener.Stop() }
            $config = @{ build = @{
                devUrl = "http://127.0.0.1:$port"
                beforeDevCommand = "pnpm exec vite --host 127.0.0.1 --port $port --strictPort"
            } } | ConvertTo-Json -Compress
            # pnpm's Windows shim does not preserve JSON argument quoting. Pass a config file instead.
            $override = Join-Path ([IO.Path]::GetTempPath()) ("keymouse-dev-" + [guid]::NewGuid() + '.json')
            try {
                [IO.File]::WriteAllText($override, $config)
                pnpm tauri dev --config $override 2>&1 | Tee-Object -FilePath $log
                if ($LASTEXITCODE -ne 0) { throw "开发编辑器启动失败，详见 $log" }
            }
            finally { Remove-Item -LiteralPath $override -ErrorAction SilentlyContinue }
        }

        'build' {
            Invoke-Step '打前端产物（pnpm build）' { pnpm build }
            $dist = Join-Path $app 'dist'
            Get-ChildItem $dist -Recurse -File |
                Measure-Object -Property Length -Sum |
                ForEach-Object { Write-Host ("dist/ 共 {0} 个文件，{1:N1} KB" -f $_.Count, ($_.Sum / 1KB)) -ForegroundColor DarkGray }
        }

        'package' {
            $env:CARGO_HTTP_CHECK_REVOKE = 'false'
            $env:CARGO_NET_RETRY = '5'
            $env:CARGO_HTTP_TIMEOUT = '120'
            Invoke-Step '编译完整 Tauri 编辑器（pnpm tauri build --no-bundle）' { pnpm tauri build --no-bundle }
            $exe = Join-Path $app 'src-tauri\target\release\KeyMouse.Editor.exe'
            if (-not (Test-Path -LiteralPath $exe)) { throw "构建没有生成预期的 exe：$exe" }
            Write-Host "可运行编辑器：$exe" -ForegroundColor Green
        }

        'check' {
            Invoke-Step '类型与模板检查（svelte-check）' { pnpm check }
        }

        'test' {
            # 两层各守一段：步骤编辑是纯函数（vitest），路径解析与读写落盘是外壳（cargo test）。
            Invoke-Step '前端单测（vitest）' { pnpm test:unit }

            $env:CARGO_HTTP_CHECK_REVOKE = 'false'
            $env:CARGO_NET_RETRY = '5'
            $env:CARGO_HTTP_TIMEOUT = '120'
            Push-Location (Join-Path $app 'src-tauri')
            try {
                Invoke-Step '外壳单测（cargo test）' { cargo test }
            }
            finally {
                Pop-Location
            }
        }

        'icons' {
            $source = Join-Path $app 'src\assets\keymouse.svg'
            $staging = Join-Path $app 'src-tauri\target\icon-export'
            $icons = Join-Path $app 'src-tauri\icons'
            Invoke-Step '生成图标（tauri icon）' { pnpm tauri icon $source --output $staging }
            # 只收桌面产物；Tauri 同时生成的 Android/iOS 子目录留在构建缓存里。
            Get-ChildItem -LiteralPath $staging -File | Copy-Item -Destination $icons -Force
        }

        'clean' {
            foreach ($dir in (Join-Path $app 'node_modules'), (Join-Path $app 'src-tauri\target'), (Join-Path $app 'dist')) {
                if (Test-Path $dir) {
                    Write-Host "删 $dir" -ForegroundColor DarkGray
                    Remove-Item -Recurse -Force $dir
                }
            }
        }
    }
}
finally {
    Pop-Location
}
