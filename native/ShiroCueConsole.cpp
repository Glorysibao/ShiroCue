// Launch the interactive CLI with real console handles. The Electron
// background process has no console to inherit. The selected directory is
// inherited as cwd and is never interpolated into a shell expression.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <tlhelp32.h>
#include <string>
#include <cwchar>
#ifdef FLOW_PROBE
#include "../tests/ConsoleProbe.h"
#endif

// Check the installed desktop path, never the name of the CLI processes.
// This avoids starting a PowerShell host on Electron's main thread.
static int desktopState(const std::wstring& program) {
    const auto start=program.find_last_of(L"\\/");
    if(start==std::wstring::npos)return 2;
    const auto name=program.substr(start+1);
    if(_wcsicmp(name.c_str(),L"ChatGPT.exe")&&_wcsicmp(name.c_str(),L"Codex.exe"))return 2;
    HANDLE list=CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0);
    if(list==INVALID_HANDLE_VALUE)return 2;
    PROCESSENTRY32W row{};
    row.dwSize=sizeof(row);
    int result=0;
    BOOL more=Process32FirstW(list,&row);
    if(!more)result=2;
    while(more){
        if(!_wcsicmp(row.szExeFile,name.c_str())){
            HANDLE proc=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,row.th32ProcessID);
            if(proc){
                wchar_t filename[32768];
                DWORD n=32768;
                if(QueryFullProcessImageNameW(proc,0,filename,&n)){
                    const std::wstring actual(filename,n);
                    const auto suffix=L"\\app\\"+name;
                    if(!_wcsicmp(filename,program.c_str())||
                       (actual.find(L"\\OpenAI.Codex_")!=std::wstring::npos&&actual.size()>=suffix.size()&&
                        !_wcsicmp(actual.c_str()+actual.size()-suffix.size(),suffix.c_str())))result=1;
                }
                CloseHandle(proc);
            }
            if(result==1)break;
        }
        more=Process32NextW(list,&row);
    }
    CloseHandle(list);
    return result;
}

int wmain(int argc,wchar_t** argv) {
    if(argc!=3)return 64;
    if(!wcscmp(argv[1],L"--desktop-state"))return desktopState(argv[2]);
    const std::wstring program=argv[1],port=argv[2];
    const auto slash=program.find_last_of(L"\\/");
    if(slash==std::wstring::npos || _wcsicmp(program.c_str()+slash+1,L"codex.exe")!=0 ||
       program.find(L'"')!=std::wstring::npos || port.empty() || port.size()>5 ||
       port.find_first_not_of(L"0123456789")!=std::wstring::npos ||
       _wtoi(port.c_str())<1 || _wtoi(port.c_str())>65535 ||
       !GetEnvironmentVariableW(L"FLOW_LINK_TOKEN",nullptr,0))return 64;
    std::wstring cmd=L"\""+program+L"\" --remote ws://127.0.0.1:"+port+L" --remote-auth-token-env FLOW_LINK_TOKEN --sandbox danger-full-access";
    // The headless launcher inherits NUL streams. Discard those references
    // before CreateProcess so Windows supplies the new console's own handles.
    SetStdHandle(STD_INPUT_HANDLE,nullptr);
    SetStdHandle(STD_OUTPUT_HANDLE,nullptr);
    SetStdHandle(STD_ERROR_HANDLE,nullptr);
#ifdef FLOW_PROBE
    return TestOnly(program,cmd);
#else
    PROCESS_INFORMATION child{};
    STARTUPINFOW si{};
    si.cb=sizeof(si);
    wchar_t title[]=L"Codex | 白铃 ShiroCue";
    si.lpTitle=title;
    if(!CreateProcessW(program.c_str(),cmd.data(),nullptr,nullptr,FALSE,CREATE_NEW_CONSOLE,
                       nullptr,nullptr,&si,&child))return 2;
    SetEnvironmentVariableW(L"FLOW_LINK_TOKEN",nullptr);
    CloseHandle(child.hThread);
    WaitForSingleObject(child.hProcess,INFINITE);
    DWORD result=1;
    GetExitCodeProcess(child.hProcess,&result);
    CloseHandle(child.hProcess);
    return static_cast<int>(result);
#endif
}

