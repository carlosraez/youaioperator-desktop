$ErrorActionPreference='Stop'
$t=$null;$e=$null
$a=[System.Management.Automation.Language.Parser]::ParseFile($args[0],[ref]$t,[ref]$e)
if($e){throw $e[0]}
$f=$a.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Clic-Posicion'},$true)
Invoke-Expression $f.Extent.Text
Add-Type @'
public class W32 {
 public struct POINT {public int X,Y;}
 public static int count,dx;
 public static int GetWindowThreadProcessId(int a,ref int pid){pid=1;return 1;}
 static POINT pos;
 public static bool SetCursorPos(int x,int y){pos.X=x;pos.Y=y;return true;}
 public static bool GetCursorPos(out POINT p){p=pos;p.X+=dx;return true;}
 public static int GetAncestor(int a,int b){return 1;}
 public static int WindowFromPoint(POINT p){return 1;}
 public static void mouse_event(int a,int b,int c,int d,System.UIntPtr e){count++;}
}
'@
function Objetivo {1}
function Estado-Clic {'ok'}
function Comprobar-Permisos {}
function Seguir-Foco {}
function Activar {throw 'reactivado'}
$script:Captura=@{h=1;w=1600;al=900;k=0.8;x=-1920;y=0;pantalla=$true;estado='ok';usada=$false}
Clic-Posicion 80 20
foreach($case in 'usada','cambio','cursor','borde'){
 $Captura.usada=$case -eq 'usada'
 $Captura.estado=if($case -eq 'cambio'){'otro'}else{'ok'}
 [W32]::dx=[int]($case -eq 'cursor')
 $x=if($case -eq 'borde'){1600}else{80}
 try{Clic-Posicion $x 20}catch{write-host $_;continue}
 throw "fallo $case"
}
if([W32]::count -ne 2){throw 'eventos'}
$Captura.usada=$false
Clic-Posicion 50 40 $false $false $null $true
if([W32]::count -ne 2){throw 'el movimiento generó un clic'}
