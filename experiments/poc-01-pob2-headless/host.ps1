# Runs in an isolated pwsh process with the portable engine as working directory.
$ErrorActionPreference = 'Stop'
if ([Environment]::CurrentDirectory -ne $PWD.Path) { throw 'Unexpected working directory' }
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class LuaHost {
    [DllImport("lua51.dll")] static extern IntPtr luaL_newstate();
    [DllImport("lua51.dll")] static extern void luaL_openlibs(IntPtr state);
    [DllImport("lua51.dll")] static extern int luaL_loadfile(IntPtr state, string file);
    [DllImport("lua51.dll")] static extern int lua_pcall(IntPtr state, int args, int results, int handler);
    [DllImport("lua51.dll")] static extern IntPtr lua_tolstring(IntPtr state, int index, IntPtr size);
    [DllImport("lua51.dll")] static extern void lua_close(IntPtr state);

    public static string Run(string file) {
        NativeLibrary.Load(System.IO.Path.GetFullPath("lua51.dll"));
        IntPtr state = luaL_newstate();
        if (state == IntPtr.Zero) throw new Exception("Cannot allocate Lua state");
        try {
            luaL_openlibs(state);
            if (luaL_loadfile(state, file) != 0 ||
                lua_pcall(state, 0, 1, 0) != 0)
                throw new Exception(Marshal.PtrToStringUTF8(lua_tolstring(state, -1, IntPtr.Zero)));
            return Marshal.PtrToStringUTF8(lua_tolstring(state, -1, IntPtr.Zero)) ?? throw new Exception("Worker returned no result");
        } finally { lua_close(state); }
    }
}
'@
Write-Output ([LuaHost]::Run((Join-Path $PSScriptRoot 'worker.lua')))
