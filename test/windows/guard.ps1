[Console]::OutputEncoding=[Text.Encoding]::UTF8
if (Get-Process Shh,shh-guard -EA 0) { '쉿을 먼저 종료하세요. 켜져 있으면 두 프로그램이 같은 마이크를 다룹니다.'; exit 1 }
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System; using System.Diagnostics; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text; using System.Threading; using System.Windows.Forms; using System.IO;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IAEV{int a();int b();int c();int d();int e();int f();int g();int h();int i();int j();int k();[PreserveSig]int SetMute([MarshalAs(UnmanagedType.Bool)]bool m,ref Guid g);[PreserveSig]int GetMute([MarshalAs(UnmanagedType.Bool)]out bool m);}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IDev{[PreserveSig]int Activate(ref Guid id,int ctx,IntPtr p,[MarshalAs(UnmanagedType.IUnknown)]out object o);int x();[PreserveSig]int GetId([MarshalAs(UnmanagedType.LPWStr)]out string id);}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IEnum{int x();[PreserveSig]int GetDefaultAudioEndpoint(int flow,int role,out IDev d);}
[ComImport,Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDE{}
public class T{
 [DllImport("user32")] static extern void keybd_event(byte vk,byte scan,uint f,UIntPtr e);
 [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32")] static extern bool AttachThreadInput(uint a,uint b,bool on);
 [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("kernel32")] static extern uint GetCurrentThreadId();
 static IAEV vol; public static string MicId; static Stopwatch sw=Stopwatch.StartNew(); static List<string> log=new List<string>();
 static void Mic(){IDev d;((IEnum)new MMDE()).GetDefaultAudioEndpoint(1,2,out d);d.GetId(out MicId);object o;Guid g=typeof(IAEV).GUID;d.Activate(ref g,23,IntPtr.Zero,out o);vol=(IAEV)o;}
 static bool Muted(){bool m;vol.GetMute(out m);return m;}
 static void Set(bool m){Guid g=Guid.Empty;vol.SetMute(m,ref g);}
 static void Say(string s){Console.WriteLine(s);}
 static Process P; static string Exe,Journal;
 static void Start(){P=new Process();P.StartInfo=new ProcessStartInfo(Exe,"--journal \""+Journal+"\" --owner 0"){UseShellExecute=false,RedirectStandardInput=true,RedirectStandardOutput=true,CreateNoWindow=true,StandardOutputEncoding=Encoding.UTF8};
  P.OutputDataReceived+=delegate(object s,DataReceivedEventArgs e){if(e.Data!=null&&!e.Data.Contains("beat"))lock(log)log.Add(e.Data);};P.Start();P.BeginOutputReadLine();Send("");}
 static void Send(string s){byte[] b=Encoding.UTF8.GetBytes(s+"\n");P.StandardInput.BaseStream.Write(b,0,b.Length);P.StandardInput.BaseStream.Flush();}
 static void Cfg(string extra){Send("{\"t\":\"config\",\"mic\":"+Json(MicId)+",\"broadcast\":{\"x\":-3000,\"y\":0,\"w\":1920,\"h\":1080}"+extra+"}");}
 static string Json(string s){return "\""+s.Replace("\\","\\\\")+"\"";}
 static void Pump(int ms){long e=sw.ElapsedMilliseconds+ms;while(sw.ElapsedMilliseconds<e){Application.DoEvents();Thread.Sleep(1);}}
 static void Key(byte k){keybd_event(k,0,0,UIntPtr.Zero);keybd_event(k,0,2,UIntPtr.Zero);}
 static long Until(bool want,int ms){long t=sw.ElapsedMilliseconds;while(sw.ElapsedMilliseconds-t<ms){if(Muted()==want)return sw.ElapsedMilliseconds-t;Application.DoEvents();}return -1;}
 static void Check(string n,bool ok,string x){Say((ok?"통과 ":"실패 ")+n+(x==""?"":"  "+x));if(!ok)Say("    "+Last());}
 static string Last(){lock(log){for(int i=log.Count-1;i>=0;i--)if(log[i].Contains("\"state\""))return log[i];return "";}}
 static void Front(Form f){uint p;uint me=GetCurrentThreadId(),o=GetWindowThreadProcessId(GetForegroundWindow(),out p);AttachThreadInput(me,o,true);f.Activate();SetForegroundWindow(f.Handle);AttachThreadInput(me,o,false);Pump(500);}
 public static void Run(string exe,string dir){
  Exe=exe;Journal=Path.Combine(dir,"muted.json");File.Delete(Journal);Mic();Set(false);Say("마이크 "+MicId);
  Form f=new Form(){Text="(3) 매니저 - Google Chrome",Width=500,Height=300,StartPosition=FormStartPosition.CenterScreen,TopMost=true};TextBox tb=new TextBox(){Top=20,Left=20,Width=400};TextBox pw=new TextBox(){Top=60,Left=20,Width=400,UseSystemPasswordChar=true};f.Controls.Add(tb);f.Controls.Add(pw);f.Show();Front(f);tb.Focus();
  Say("시험 창이 앞에 있음: "+(GetForegroundWindow()==f.Handle));
  Start();Cfg("");Pump(1500);lock(log)foreach(string l in log)Say("  "+l);
  List<long> on=new List<long>(),off=new List<long>();
  for(int i=0;i<5;i++){Key(0x41);on.Add(Until(true,1500));off.Add(Until(false,3000));Pump(200);}
  Check("치면 끄고 멈추면 켬",on.TrueForAll(delegate(long x){return x>=0;})&&off.TrueForAll(delegate(long x){return x>=0;}),"끄기 "+string.Join(",",on)+"ms / 다시 켜기 "+string.Join(",",off)+"ms");
  Say("  "+Last());
  Key(0x10);Key(0x09);Key(0x7C);Check("Shift·Tab·F13은 무시",Until(true,400)<0,"");
  keybd_event(0x11,0,0,UIntPtr.Zero);Key(0x43);keybd_event(0x11,0,2,UIntPtr.Zero);Check("Ctrl+C는 무시",Until(true,400)<0,"");
  Pump(1000);Cfg(",\"exempt\":[{\"exe\":\"powershell.exe\",\"title\":\"매니저\"}]");Pump(300);Key(0x41);Check("예외 창은 끄지 않음",Until(true,500)<0,"");
  Cfg(",\"paused\":true");Pump(300);Key(0x41);Check("일시 정지 중에는 끄지 않음",Until(true,500)<0,"");
  Send("{\"t\":\"manual\"}");long man=Until(true,500);Check("단축키 보호",man>=0,man+"ms");Send("{\"t\":\"manual\"}");Until(false,1000);
  Cfg("");Pump(300);Set(true);Key(0x41);Pump(1500);Check("직접 끈 마이크는 그대로 둠",Muted(),"");Set(false);Pump(500);
  // 방송 모니터로 취급
  Send("{\"t\":\"config\",\"mic\":"+Json(MicId)+",\"broadcast\":{\"x\":0,\"y\":0,\"w\":"+Screen.PrimaryScreen.Bounds.Width+",\"h\":"+Screen.PrimaryScreen.Bounds.Height+"}}");Pump(500);
  tb.Focus();Pump(3000);Say("  키 전 음소거 "+Muted()+" "+Last());int n0;lock(log)n0=log.Count;Key(0x41);long z=Until(true,500);Check("방송 모니터에서는 끄지 않음",z<0,z+"ms");Pump(1500);lock(log)for(int i=n0;i<log.Count;i++)Say("    > "+log[i].Substring(0,130));
  Say("  tb 포커스 "+tb.Focused+" 음소거 "+Muted());pw.Focus();long pf=Until(true,2000);Check("방송 모니터의 비밀번호 칸(Windows 기본 입력란)",pf>=0,pf+"ms");tb.Focus();Pump(200);long pr=Until(false,7000);Check("비밀번호 칸을 떠나면 켬",pr>=0,pr+"ms");
  Cfg("");Pump(400);
  Key(0x41);Until(true,1000);P.Kill();long k=Until(false,3000);Check("보조 프로그램 강제 종료 뒤 복구",k>=0,k+"ms");Pump(800);
  Start();Cfg("");Pump(1200);Key(0x41);Until(true,1000);P.StandardInput.Close();long c=Until(false,3000);Check("앱이 닫히면 복구",c>=0,c+"ms");Check("보조 프로그램도 끝남",P.WaitForExit(2000),"");
  Start();Cfg("");Pump(1200);Key(0x41);Until(true,1000);foreach(Process q in Process.GetProcessesByName("shh-guard"))try{q.Kill();}catch{}Pump(1500);bool left=Muted();Check("모두 강제 종료되면 꺼진 채 남음(예상)",left,"기록 파일 "+File.Exists(Journal));
  Start();Cfg("");long r=Until(false,3000);Check("다음 실행 때 복구",r>=0,r+"ms");P.StandardInput.Close();P.WaitForExit(2000);Pump(300);
  Check("끝난 뒤 마이크 켜짐",!Muted(),"");Check("남은 프로세스 없음",Process.GetProcessesByName("shh-guard").Length==0,"");f.Close();
 }}
'@
[T]::Run("$env:LOCALAPPDATA\Programs\shh\resources\shh-guard.exe",(Get-Location).Path)
