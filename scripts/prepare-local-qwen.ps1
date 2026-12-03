# Optional development/pilot provisioning. Never executed by normal builds.
param([switch]$DownloadModel)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Join-Path $PSScriptRoot '..\dist\local-agent\vision\lord-qwen'
$root = [IO.Path]::GetFullPath($root)
New-Item -ItemType Directory -Force -Path $root | Out-Null
function Get-VerifiedFile([string]$Url,[string]$Path,[string]$Sha) {
    if ((Test-Path -LiteralPath $Path) -and (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() -eq $Sha) { return }
    $part = "$Path.$([guid]::NewGuid()).part"
    try {
        & curl.exe --fail --location --proto '=https' --proto-redir '=https' --retry 2 --connect-timeout 30 --max-time 1800 --output $part $Url
        if ($LASTEXITCODE -ne 0) { throw "Download failed: $Url" }
        if ((Get-FileHash -LiteralPath $part -Algorithm SHA256).Hash.ToLowerInvariant() -ne $Sha) { throw "SHA256 mismatch: $Url" }
        Move-Item -LiteralPath $part -Destination $Path -Force
    } finally { Remove-Item -LiteralPath $part -Force -ErrorAction SilentlyContinue }
}
$archive = Join-Path $root 'llama-b12024-bin-win-cpu-x64.zip'
Get-VerifiedFile 'https://github.com/ggml-org/llama.cpp/releases/download/b12024/llama-b12024-bin-win-cpu-x64.zip' $archive 'a8a1bc0167c594c377255e54aab617b288a38e09efb50f39ac5bd087e4398f72'
$stage = Join-Path $root "runtime-$([guid]::NewGuid())"
try {
    Expand-Archive -LiteralPath $archive -DestinationPath $stage
    $exe = @(Get-ChildItem -LiteralPath $stage -Recurse -Filter 'llama-mtmd-cli.exe')
    if ($exe.Count -ne 1) { throw 'Pinned release does not contain exactly one llama-mtmd-cli.exe' }
    # Preserve the entire verified distribution, including notices and DLLs.
    Copy-Item -Path (Join-Path $exe[0].Directory.FullName '*') -Destination $root -Recurse -Force
    $licenses = Join-Path $root 'licenses'
    New-Item -ItemType Directory -Force -Path $licenses | Out-Null
    Get-ChildItem -LiteralPath $stage -Recurse -File | Where-Object Name -Match 'license|notice|copying' | ForEach-Object {
        $relative = [IO.Path]::GetRelativePath($stage,$_.FullName)
        $dest = Join-Path $licenses $relative
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
        Copy-Item -LiteralPath $_.FullName -Destination $dest -Force
    }
    if (-not (Get-ChildItem -LiteralPath $licenses -Recurse -File)) { throw 'Runtime license notices absent' }
} finally { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
if ($DownloadModel) {
    $base = 'https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF/resolve/8d43d974efc48399cb58957ad49c8b26bf5a109c'
    Get-VerifiedFile "$base/Qwen3.5-4B-Q4_K_M.gguf" (Join-Path $root 'Qwen3.5-4B-Q4_K_M.gguf') '217002fa8008ef4fc6d548353a3aebef055a96e6ff8e0e2c0953ef8254a89c14'
    Get-VerifiedFile "$base/mmproj-Qwen3.5-4B-BF16.gguf" (Join-Path $root 'mmproj-Qwen3.5-4B-BF16.gguf') 'aebc8a348f0be53d0eb7efc28fd2a42aa224c800a6c83fc9d42d5b96c7fa47c0'
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'qwen-NOTICE.md') -Destination $root -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'qwen-LICENSE') -Destination $root -Force
Write-Output "Optional local Qwen runtime prepared; model download requested: $DownloadModel"
