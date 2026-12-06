using System.Runtime.CompilerServices;

namespace YamStudio.Theseus.WebApi.Tests;

/// <summary>
/// Every test host except the sign-in tests runs with the development switch on (the fixed development owner), exactly as a developer
/// or the Playwright run does. Sign-in tests turn it off with <c>UseSetting(SignIn.DevFlagKey, "0")</c> and give their own settings.
/// </summary>
internal static class DevSignIn
{
    [ModuleInitializer]
    internal static void Enable() => Environment.SetEnvironmentVariable(SignIn.DevFlagKey, "1");
}
