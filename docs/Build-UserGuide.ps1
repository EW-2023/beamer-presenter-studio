[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$guideDirectory = $PSScriptRoot
$studioDirectory = Split-Path -Parent $guideDirectory
$readme = [IO.File]::ReadAllText((Join-Path $studioDirectory 'README.md'))
$compiler = Get-Command xelatex -CommandType Application -ErrorAction Stop
$tempParent = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).ProviderPath.TrimEnd([IO.Path]::DirectorySeparatorChar)
$stage = Join-Path $tempParent ('studio-guide-' + [Guid]::NewGuid().ToString('N'))
$null = New-Item -Path $stage -ItemType Directory
$utf8 = [Text.UTF8Encoding]::new($false)

try {
    Copy-Item -LiteralPath (Join-Path $guideDirectory 'user-guide.tex') -Destination $stage
    Copy-Item -LiteralPath (Join-Path $guideDirectory 'figures') -Destination $stage -Recurse
    $fence = ([string][char]96) * 3
    foreach ($example in @{ beamer = 'tex'; script = 'md' }.GetEnumerator()) {
        $marker = '<!-- guide-example: ' + $example.Key + ' -->'
        $pattern = '(?m)^' + [regex]::Escape($marker) + '\r?\n' + $fence + '\w+\r?\n([\s\S]+?)^' + $fence + '\r?$'
        $matches = [regex]::Matches($readme, $pattern)
        if ($matches.Count -ne 1) { throw "Expected one README example for $($example.Key)." }
        $file = Join-Path $stage ('example.' + $example.Value)
        [IO.File]::WriteAllText($file, $matches[0].Groups[1].Value, $utf8)
    }

    Push-Location -LiteralPath $stage
    try {
        for ($pass = 1; $pass -le 3; $pass++) {
            & $compiler.Source -no-shell-escape -halt-on-error -interaction=batchmode -file-line-error 'user-guide.tex'
            if ($LASTEXITCODE -ne 0) {
                Get-Content -LiteralPath 'user-guide.log' -Tail 45
                throw "XeLaTeX failed on pass $pass."
            }
        }
        $warnings = Select-String -LiteralPath 'user-guide.log' -Pattern 'Overfull|Missing character|undefined references|Rerun to get|LaTeX Font Warning:.*substituted|Font shape.*undefined|Hyper reference.*undefined'
        if ($warnings) {
            $warnings | ForEach-Object { Write-Warning $_.Line }
            throw 'Correct the PDF build diagnostics before publishing.'
        }
        $warnings = Select-String -LiteralPath 'user-guide.log' -Pattern 'Underfull'
        if ($warnings) { $warnings | ForEach-Object { Write-Warning $_.Line } }
    } finally {
        Pop-Location
    }

    $output = Join-Path $studioDirectory 'Beamer Presenter Studio - User Guide.pdf'
    Copy-Item -LiteralPath (Join-Path $stage 'user-guide.pdf') -Destination $output -Force
    Write-Output $output
} finally {
    $resolved = (Resolve-Path -LiteralPath $stage).ProviderPath
    if ($resolved -ine $stage -or (Split-Path -Parent $resolved) -ine $tempParent) {
        throw 'Unexpected temporary build path.'
    }
    $entries = @((Get-Item -LiteralPath $resolved -Force)) + @(Get-ChildItem -LiteralPath $resolved -Recurse -Force)
    if ($entries | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }) {
        throw 'A temporary build entry redirects outside the build directory.'
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
