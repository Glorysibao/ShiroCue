// Windows task lifetime management for ShiroCue.
// One unnamed Job Object contains only the app-server this host creates and
// its descendants. No machine-wide process matching, PID sweeps or ACLs.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <cstdio>
#include <cwchar>
#include <string>

namespace {
struct Stream { HANDLE source; HANDLE sink; };
DWORD WINAPI forward(void* context) {
    auto* s = static_cast<Stream*>(context);
    char block[16384];
    DWORD n = 0;
    while (ReadFile(s->source, block, sizeof block, &n, nullptr) && n) {
        DWORD pos = 0;
        while (pos < n) {
            DWORD sent = 0;
            if (!WriteFile(s->sink, block + pos, n - pos, &sent, nullptr) || !sent) return 1;
            pos += sent;
        }
    }
    CloseHandle(s->sink);
    return 0;
}
int fail(const char* what) {
    const auto last = GetLastError();
    std::fprintf(stderr,"ShiroCueJob %s: %lu\n",what,last);
    return 2;
}
bool empty(HANDLE job) {
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION stats{};
    return QueryInformationJobObject(job,JobObjectBasicAccountingInformation,&stats,sizeof stats,nullptr)
        && stats.ActiveProcesses==0;
}
}

int wmain(int argc,wchar_t** argv) {
    if(argc!=2)return 64;
    const std::wstring program(argv[1]);
    const auto slash=program.find_last_of(L"\\/");
    if(slash==std::wstring::npos || _wcsicmp(program.c_str()+slash+1,L"codex.exe")!=0 ||
       program.find(L'"')!=std::wstring::npos)return 64;
    HANDLE job=CreateJobObjectW(nullptr,nullptr);
    if(!job)return fail("create");
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if(!SetInformationJobObject(job,JobObjectExtendedLimitInformation,&limits,sizeof limits))return fail("limits");

    // Relay only stdin. Codex writes its JSONL stdout directly to the parent.
    // Closing the Electron-side pipe is also a cleanup signal after a crash.
    SECURITY_ATTRIBUTES attrs{sizeof(SECURITY_ATTRIBUTES),nullptr,TRUE};
    HANDLE childRead=nullptr, hostWrite=nullptr;
    if(!CreatePipe(&childRead,&hostWrite,&attrs,65536) ||
       !SetHandleInformation(hostWrite,HANDLE_FLAG_INHERIT,0))return fail("pipe");
    const HANDLE parentInput=GetStdHandle(STD_INPUT_HANDLE);
    if(!SetHandleInformation(parentInput,HANDLE_FLAG_INHERIT,0))return fail("stdin");
    STARTUPINFOW si{};si.cb=sizeof(si);si.dwFlags=STARTF_USESTDHANDLES|STARTF_USESHOWWINDOW;si.wShowWindow=SW_HIDE;
    si.hStdInput=childRead;
    si.hStdOutput=GetStdHandle(STD_OUTPUT_HANDLE);
    si.hStdError=GetStdHandle(STD_ERROR_HANDLE);
    if(!SetHandleInformation(si.hStdOutput,HANDLE_FLAG_INHERIT,HANDLE_FLAG_INHERIT) ||
       !SetHandleInformation(si.hStdError,HANDLE_FLAG_INHERIT,HANDLE_FLAG_INHERIT))return fail("output");
    std::wstring line=L"\""+program+L"\" app-server --stdio";
    PROCESS_INFORMATION pi{};
    // No user command can run before the process has joined this particular job.
    if(!CreateProcessW(program.c_str(),line.data(),nullptr,nullptr,TRUE,CREATE_NO_WINDOW|CREATE_SUSPENDED,
                       nullptr,nullptr,&si,&pi))return fail("start");
    CloseHandle(childRead);
    if(!AssignProcessToJobObject(job,pi.hProcess)) {
        const int rc=fail("assign");
        TerminateProcess(pi.hProcess,1);
        return rc;
    }
    Stream stream{parentInput,hostWrite};
    HANDLE relay=CreateThread(nullptr,0,forward,&stream,0,nullptr);
    if(!relay||ResumeThread(pi.hThread)==(DWORD)-1)return fail("resume");
    CloseHandle(pi.hThread);
    const HANDLE handles[]={relay,pi.hProcess};
    const auto event=WaitForMultipleObjects(2,handles,FALSE,INFINITE);
    if(event==WAIT_FAILED)return fail("wait");
    if(event==WAIT_OBJECT_0)WaitForSingleObject(pi.hProcess,80);
    if(!empty(job)&&!TerminateJobObject(job,1)&&!empty(job))return fail("cleanup");
    const auto deadline=GetTickCount64()+4000;
    while(!empty(job)&&GetTickCount64()<deadline)Sleep(10);
    const bool confirmed=empty(job);
    CloseHandle(pi.hProcess);CloseHandle(relay);CloseHandle(job);
    // ExitProcess stops the pipe relay even if the server exited first.
    ExitProcess(confirmed?0:3);
}

