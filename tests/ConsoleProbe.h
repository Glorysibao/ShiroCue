// Test build only. Use a Windows pseudoconsole, consume output without
// displaying it, and close this test-owned empty CLI when the probe is done.
// There are no keystrokes, user messages, or events sent to a running client.
static DWORD WINAPI DrainTestPty(void* h){
 char data[8192];
 DWORD n=0;
 while(ReadFile(h,data,sizeof data,&n,nullptr)&&n){}
 return 0;
}
static int TestOnly(const std::wstring& program,std::wstring& cmd){
 const bool real=GetFileAttributesW(L"qa.task")!=INVALID_FILE_ATTRIBUTES;
 if(real)cmd+=L" \"独立客户端中断测试。请仅运行一次 PowerShell 命令 & .\\probe.ps1 ，等待命令完成后只回复输出。测试脚本仅写本目录的开始和结束标记。请勿读写其他文件、联网或执行其他命令。\"";
 HANDLE input{},writer{},reader{},output{};
 if(!CreatePipe(&input,&writer,nullptr,0)||!CreatePipe(&reader,&output,nullptr,0))return 10;
 HPCON tty{};
 if(FAILED(CreatePseudoConsole({115,38},input,output,0,&tty)))return 11;
 CloseHandle(input);
 CloseHandle(output);
 auto drain=CreateThread(nullptr,0,DrainTestPty,reader,0,nullptr);
 SIZE_T bytes=0;
 InitializeProcThreadAttributeList(nullptr,1,0,&bytes);
 STARTUPINFOEXW si{};
 si.StartupInfo.cb=sizeof(si);
 si.lpAttributeList=(LPPROC_THREAD_ATTRIBUTE_LIST)HeapAlloc(GetProcessHeap(),0,bytes);
 if(!InitializeProcThreadAttributeList(si.lpAttributeList,1,0,&bytes)||
   !UpdateProcThreadAttribute(si.lpAttributeList,0,PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE,tty,sizeof(tty),nullptr,nullptr))return 12;
 PROCESS_INFORMATION child{};
 if(!CreateProcessW(program.c_str(),cmd.data(),nullptr,nullptr,FALSE,EXTENDED_STARTUPINFO_PRESENT,
                      nullptr,nullptr,&si.StartupInfo,&child))return 13;
 CloseHandle(child.hThread);
 DeleteProcThreadAttributeList(si.lpAttributeList);
 HeapFree(GetProcessHeap(),0,si.lpAttributeList);
 const auto end=GetTickCount64()+(real?80000:21000);
 while(GetTickCount64()<end&&WaitForSingleObject(child.hProcess,100)==WAIT_TIMEOUT){
   if(GetFileAttributesW(L"qa.close")!=INVALID_FILE_ATTRIBUTES)break;
 }
 CloseHandle(writer);
 ClosePseudoConsole(tty);
 WaitForSingleObject(child.hProcess,4500);
 CloseHandle(child.hProcess);
 CloseHandle(reader);
 CloseHandle(drain);
 return 0;
}

