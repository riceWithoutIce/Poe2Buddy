# Runs in an isolated PowerShell process (pwsh 7 or Windows PowerShell 5.1)
# with the portable PoB2 engine directory as working directory.
$ErrorActionPreference = 'Stop'
if ([Environment]::CurrentDirectory -ne $PWD.Path) { throw 'Unexpected working directory' }
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class LuaHost {
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr LoadLibrary(string lpFileName);
    [DllImport("lua51.dll", CallingConvention = CallingConvention.Cdecl)]
    static extern IntPtr luaL_newstate();
    [DllImport("lua51.dll", CallingConvention = CallingConvention.Cdecl)]
    static extern void luaL_openlibs(IntPtr state);
    [DllImport("lua51.dll", CallingConvention = CallingConvention.Cdecl)]
    static extern int luaL_loadfile(IntPtr state, byte[] fileUtf8);
    [DllImport("lua51.dll", CallingConvention = CallingConvention.Cdecl)]
    static extern int lua_pcall(IntPtr state, int args, int results, int handler);
    [DllImport("lua51.dll", CallingConvention = CallingConvention.Cdecl)]
    static extern IntPtr lua_tolstring(IntPtr state, int index, out UIntPtr len);
    [DllImport("lua51.dll", CallingConvention = CallingConvention.Cdecl)]
    static extern void lua_close(IntPtr state);

    static string ReadUtf8(IntPtr state, int index) {
        UIntPtr len;
        IntPtr ptr = lua_tolstring(state, index, out len);
        if (ptr == IntPtr.Zero) return null;
        int count = checked((int)len.ToUInt64());
        byte[] bytes = new byte[count];
        if (count > 0) Marshal.Copy(ptr, bytes, 0, count);
        return Encoding.UTF8.GetString(bytes);
    }

    public static string Run(string file) {
        IntPtr lib = LoadLibrary(System.IO.Path.GetFullPath("lua51.dll"));
        if (lib == IntPtr.Zero) throw new Exception("Failed to load lua51.dll: Win32 error " + Marshal.GetLastWin32Error());
        IntPtr state = luaL_newstate();
        if (state == IntPtr.Zero) throw new Exception("Cannot allocate Lua state");
        try {
            luaL_openlibs(state);
            byte[] pathBytes = Encoding.UTF8.GetBytes(file + "\0");
            if (luaL_loadfile(state, pathBytes) != 0 || lua_pcall(state, 0, 1, 0) != 0) {
                throw new Exception(ReadUtf8(state, -1) ?? "Lua worker failed");
            }
            string result = ReadUtf8(state, -1);
            if (result == null) throw new Exception("Worker returned no result");
            return result;
        } finally {
            lua_close(state);
        }
    }
}
'@
Write-Output ([LuaHost]::Run((Join-Path $PSScriptRoot 'worker.lua')))
