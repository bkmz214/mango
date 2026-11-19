# Подпись Mango Music локальным самоподписанным сертификатом.
param([string]$Exe = "C:\Users\bkmz214\Desktop\deep\musichub\MangoMusic.exe")

$signtool = "C:\Program Files (x86)\Windows Kits\10\bin\10.0.19041.0\x64\signtool.exe"
if (-not (Test-Path $signtool)) {
  $signtool = (Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin" -Recurse -Filter signtool.exe |
    Where-Object { $_.FullName -like "*x64*" } | Select-Object -First 1).FullName
}

$cert = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
  Where-Object { $_.Subject -like "*Mango Music*" } | Select-Object -First 1
if (-not $cert) {
  $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject "CN=Mango Music, O=Bkmz" \
    -CertStoreLocation Cert:\CurrentUser\My -KeyUsage DigitalSignature \
    -FriendlyName "Mango Music (self-signed)" -NotAfter (Get-Date).AddYears(5)
  foreach ($name in @("Root", "TrustedPublisher")) {
    $st = New-Object System.Security.Cryptography.X509Certificates.X509Store($name, "CurrentUser")
    $st.Open("ReadWrite"); $st.Add($cert); $st.Close()
  }
}

& $signtool sign /fd SHA256 /sha1 $cert.Thumbprint /q $Exe
Get-AuthenticodeSignature $Exe | ForEach-Object { "status=" + $_.Status + " signer=" + $_.SignerCertificate.Subject }
