/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

#include "childProcess.hpp"
#include "konjugate/processExit.hpp"
#include "windowsCommandLine.hpp"
#include <cstdio>
#include <cstring>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <thread>
#include <type_traits>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <atomic>
#include <cerrno>
#include <csignal>
#include <fcntl.h>
#include <poll.h>
#include <sys/wait.h>
#include <unistd.h>
#ifdef __APPLE__
#include <crt_externs.h>
#else
extern char** environ;
#endif
#endif

namespace konjugate {

namespace {
constexpr std::size_t keptDiagnostics = 8192;

std::string frameHeader(std::size_t size) {
    if (size > 0xffffffffu) throw std::runtime_error("A message to the program is too large.");
    std::string header(4, '\0');
    header[0] = static_cast<char>((size >> 24) & 0xff);
    header[1] = static_cast<char>((size >> 16) & 0xff);
    header[2] = static_cast<char>((size >> 8) & 0xff);
    header[3] = static_cast<char>(size & 0xff);
    return header;
}

#ifndef _WIN32
// Each started program leads a process group of its own, so what it starts in turn (a solver it runs, say) is ended with it. The groups
// still alive are kept here, in slots a signal handler can read, for endChildProcessGroups(): as many as a batch may start workers
// (`--jobs` up to 4,096, docs/engineCli.md), so none is left running when the engine is stopped.
constexpr std::size_t groupSlots = 4096;
std::atomic<pid_t> liveGroups[groupSlots];

void keepGroup(pid_t group) {
    for (auto& slot : liveGroups) {
        pid_t empty = 0;
        if (slot.compare_exchange_strong(empty, group)) return;
    }
}

void forgetGroup(pid_t group) {
    for (auto& slot : liveGroups) {
        pid_t kept = group;
        if (slot.compare_exchange_strong(kept, 0)) return;
    }
}

char** currentEnvironment() {
#ifdef __APPLE__
    return *_NSGetEnviron();
#else
    return environ;
#endif
}

// Everything a child needs to run a command, made in the parent before fork(). Between fork() and exec the child of a process with
// threads may only make async-signal-safe calls: no allocation (another thread may have held malloc's lock at the fork, which would never
// be released) and so no setenv() and no execvp() (which allocates while it searches PATH on some C libraries). So the arguments, both
// environments and every place the program could be are laid out here, and the child only picks among them and calls execve().
struct PreparedCommand {
    std::vector<std::string> argumentText;
    std::vector<char*> arguments;
    // The environment with KONJUGATE_OWN_PROCESS_GROUP=1, used when the child leads its own group, and the one without, as inherited.
    std::vector<std::string> ownGroupText, inheritedText;
    std::vector<char*> ownGroupEnvironment, inheritedEnvironment;
    std::vector<std::string> candidates;

    // `arguments` and the environments point into the texts beside them: moved, a vector keeps its elements where they are; copied, the
    // pointers would be the original's. So it is moved, never copied.
    PreparedCommand() = default;
    PreparedCommand(const PreparedCommand&) = delete;
    PreparedCommand& operator=(const PreparedCommand&) = delete;
    PreparedCommand(PreparedCommand&&) noexcept = default;
    PreparedCommand& operator=(PreparedCommand&&) noexcept = default;
};
static_assert(!std::is_copy_constructible_v<PreparedCommand> && !std::is_copy_assignable_v<PreparedCommand> && std::is_move_constructible_v<PreparedCommand>,
              "PreparedCommand holds pointers into its own texts: moved, never copied.");

void setVariable(std::vector<std::string>& variables, const std::string& name, const std::string& value) {
    const auto prefix = name + "=";
    std::erase_if(variables, [&](const std::string& entry) { return entry.compare(0, prefix.size(), prefix) == 0; });
    variables.push_back(prefix + value);
}

std::vector<char*> pointersTo(std::vector<std::string>& texts) {
    std::vector<char*> pointers;
    pointers.reserve(texts.size() + 1);
    for (auto& text : texts) pointers.push_back(text.data());
    pointers.push_back(nullptr);
    return pointers;
}

PreparedCommand prepareCommand(const std::vector<std::string>& command, const std::vector<std::pair<std::string, std::string>>& environment) {
    PreparedCommand prepared;
    prepared.argumentText = command;
    prepared.arguments = pointersTo(prepared.argumentText);
    std::vector<std::string> inherited;
    for (char** entry = currentEnvironment(); entry && *entry; ++entry) inherited.emplace_back(*entry);
    // In the order the child used to set them: its group's variable first, then the caller's, which win.
    prepared.inheritedText = inherited;
    prepared.ownGroupText = inherited;
    setVariable(prepared.ownGroupText, "KONJUGATE_OWN_PROCESS_GROUP", "1");
    for (const auto& [name, value] : environment) {
        setVariable(prepared.inheritedText, name, value);
        setVariable(prepared.ownGroupText, name, value);
    }
    prepared.inheritedEnvironment = pointersTo(prepared.inheritedText);
    prepared.ownGroupEnvironment = pointersTo(prepared.ownGroupText);
    // As execvp() searches: a name with a slash is used as it is; otherwise each directory of the child's PATH in turn (an empty one is the
    // working directory), or the system's default path when PATH is unset.
    const auto& program = command.front();
    if (program.find('/') != std::string::npos) {
        prepared.candidates.push_back(program);
        return prepared;
    }
    std::string path = "/usr/bin:/bin";
    for (const auto& entry : prepared.inheritedText) {
        if (entry.compare(0, 5, "PATH=") == 0) path = entry.substr(5);
    }
    std::size_t start = 0;
    while (true) {
        const auto end = path.find(':', start);
        const auto directory = path.substr(start, end == std::string::npos ? std::string::npos : end - start);
        prepared.candidates.push_back((directory.empty() ? std::string(".") : directory) + "/" + program);
        if (end == std::string::npos) break;
        start = end + 1;
    }
    return prepared;
}
#endif

std::uint32_t frameLength(const std::string& header) {
    return (static_cast<std::uint32_t>(static_cast<unsigned char>(header[0])) << 24) |
           (static_cast<std::uint32_t>(static_cast<unsigned char>(header[1])) << 16) |
           (static_cast<std::uint32_t>(static_cast<unsigned char>(header[2])) << 8) |
            static_cast<std::uint32_t>(static_cast<unsigned char>(header[3]));
}
}

struct ChildProcess::Impl {
    std::mutex diagnosticsMutex;
    std::string diagnostics;
    std::thread stderrReader;
    std::string pending;
    bool echo = false;
#ifdef _WIN32
    HANDLE process = NULL;
    HANDLE job = NULL;
    HANDLE stdinWrite = NULL;
    HANDLE stdoutRead = NULL;
    HANDLE stderrRead = NULL;
#else
    pid_t pid = -1;
    int stdinFd = -1;
    int stdoutFd = -1;
    int stderrFd = -1;
#endif

    void keep(const char* bytes, std::size_t size) {
        std::lock_guard lock(diagnosticsMutex);
        if (echo) {
            std::fwrite(bytes, 1, size, stderr);
            std::fflush(stderr);
        }
        diagnostics.append(bytes, size);
        if (diagnostics.size() > keptDiagnostics) diagnostics.erase(0, diagnostics.size() - keptDiagnostics);
    }
};

#ifndef _WIN32
ChildProcess::ChildProcess(const std::vector<std::vector<std::string>>& commands, const std::vector<std::pair<std::string, std::string>>& environment,
                           bool echoDiagnostics)
    : impl_(new Impl) {
    // Owned here until a program has started: a constructor that throws runs no destructor.
    std::unique_ptr<Impl> owned(impl_);
    impl_->echo = echoDiagnostics;
    std::string tried;
    for (const auto& command : commands) {
        if (command.empty()) continue;
        const auto prepared = prepareCommand(command, environment);
        int pipes[4][2];
        auto& inPipe = pipes[0];
        auto& outPipe = pipes[1];
        auto& errPipe = pipes[2];
        auto& execPipe = pipes[3];
        const auto closeAll = [&](int made) {
            for (int index = 0; index < made; ++index) for (const int fd : pipes[index]) ::close(fd);
        };
        int made = 0;
        while (made < 4 && ::pipe(pipes[made]) == 0) ++made;
        if (made < 4) {
            closeAll(made);
            throw std::runtime_error("Could not make the pipes to start a program.");
        }
        // Every end close-on-exec: another program started meanwhile (a batch's next worker, a compiler another thread runs) must not hold
        // this one's pipes open, or this child would never see its input end. The child's own stdio, made by dup2 below, is inherited.
        for (auto& pipe : pipes) for (const int fd : pipe) ::fcntl(fd, F_SETFD, FD_CLOEXEC);
        const pid_t pid = ::fork();
        if (pid < 0) {
            closeAll(4);
            throw std::runtime_error("Could not start a program.");
        }
        if (pid == 0) {
            // Only async-signal-safe calls from here to exec: everything was prepared before fork() (see PreparedCommand).
            // Its own process group, which the worker's SDK reads from KONJUGATE_OWN_PROCESS_GROUP to end what it started when it leaves.
            char* const* childEnvironment = ::setpgid(0, 0) == 0 ? prepared.ownGroupEnvironment.data() : prepared.inheritedEnvironment.data();
            ::dup2(inPipe[0], STDIN_FILENO);
            ::dup2(outPipe[1], STDOUT_FILENO);
            ::dup2(errPipe[1], STDERR_FILENO);
            for (int fd : {inPipe[0], inPipe[1], outPipe[0], outPipe[1], errPipe[0], errPipe[1], execPipe[0]}) ::close(fd);
            // As execvp(): go on past a place where it is not (or cannot be reached), report EACCES if some place refused it, and stop
            // at any other failure.
            int failure = ENOENT;
            bool refused = false;
            for (const auto& candidate : prepared.candidates) {
                ::execve(candidate.c_str(), prepared.arguments.data(), childEnvironment);
                failure = errno;
                if (failure == EACCES) refused = true;
                if (failure != ENOENT && failure != ENOTDIR && failure != EACCES && failure != ELOOP && failure != ENAMETOOLONG) break;
            }
            if (refused && (failure == ENOENT || failure == ENOTDIR || failure == ELOOP || failure == ENAMETOOLONG)) failure = EACCES;
            [[maybe_unused]] const auto written = ::write(execPipe[1], &failure, sizeof(failure));
            ::_exit(127);
        }
        // Set here too, so the group exists before anything could signal it, whichever of the two runs first.
        ::setpgid(pid, pid);
        keepGroup(pid);
        childProcessGroupsEnder.store(&endChildProcessGroups);
        for (int fd : {inPipe[0], outPipe[1], errPipe[1], execPipe[1]}) ::close(fd);
        int failure = 0;
        const auto got = ::read(execPipe[0], &failure, sizeof(failure));
        ::close(execPipe[0]);
        if (got > 0) {
            // That command could not be started: try the next.
            forgetGroup(pid);
            ::waitpid(pid, nullptr, 0);
            for (int fd : {inPipe[1], outPipe[0], errPipe[0]}) ::close(fd);
            tried += (tried.empty() ? "" : ", ") + command[0];
            continue;
        }
        impl_->pid = pid;
        impl_->stdinFd = inPipe[1];
        impl_->stdoutFd = outPipe[0];
        impl_->stderrFd = errPipe[0];
        // A child that dies makes a write to its stdin raise SIGPIPE; it is reported as an error instead.
        std::signal(SIGPIPE, SIG_IGN);
        impl_->stderrReader = std::thread([impl = impl_] {
            char buffer[1024];
            while (true) {
                const auto count = ::read(impl->stderrFd, buffer, sizeof(buffer));
                if (count < 0 && errno == EINTR) continue;
                if (count <= 0) return;
                impl->keep(buffer, static_cast<std::size_t>(count));
            }
        });
        owned.release();
        return;
    }
    throw std::runtime_error("None of these could be started: " + tried + ".");
}

ChildProcess::~ChildProcess() {
    if (impl_->stdinFd >= 0) ::close(impl_->stdinFd);
    if (impl_->pid > 0) {
        // Its stdin closed, a well-behaved program ends; one that does not is ended. Either way, whatever it started that is still in its
        // group is ended with it. The program is not reaped until then (WNOWAIT), so its group's id cannot have been given to another.
        bool ended = false;
        for (int waited = 0; waited < 20 && !ended; ++waited) {
            siginfo_t information{};
            ended = ::waitid(P_PID, static_cast<id_t>(impl_->pid), &information, WEXITED | WNOHANG | WNOWAIT) == 0 && information.si_pid == impl_->pid;
            if (!ended) std::this_thread::sleep_for(std::chrono::milliseconds(10));
        }
        ::kill(-impl_->pid, SIGKILL);
        if (!ended) ::kill(impl_->pid, SIGKILL);
        forgetGroup(impl_->pid);
        ::waitpid(impl_->pid, nullptr, 0);
    }
    if (impl_->stdoutFd >= 0) ::close(impl_->stdoutFd);
    if (impl_->stderrReader.joinable()) impl_->stderrReader.join();
    if (impl_->stderrFd >= 0) ::close(impl_->stderrFd);
    delete impl_;
}

void ChildProcess::writeFrame(const std::string& payload) {
    const auto frame = frameHeader(payload.size()) + payload;
    std::size_t written = 0;
    while (written < frame.size()) {
        const auto count = ::write(impl_->stdinFd, frame.data() + written, frame.size() - written);
        if (count < 0 && errno == EINTR) continue;
        if (count <= 0) throw std::runtime_error("The program stopped taking input.");
        written += static_cast<std::size_t>(count);
    }
}

bool ChildProcess::readFrame(std::string& payload, std::chrono::milliseconds limit) {
    const auto deadline = limit == noLimit ? std::chrono::steady_clock::time_point::max() : std::chrono::steady_clock::now() + limit;
    auto& pending = impl_->pending;
    while (true) {
        if (pending.size() >= 4) {
            const auto size = frameLength(pending);
            if (pending.size() >= 4 + static_cast<std::size_t>(size)) {
                payload = pending.substr(4, size);
                pending.erase(0, 4 + static_cast<std::size_t>(size));
                return true;
            }
        }
        if (limit != noLimit) {
            const auto left = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - std::chrono::steady_clock::now()).count();
            if (left <= 0) throw std::runtime_error("The program did not answer within " + std::to_string(limit.count() / 1000) + " s.");
            pollfd watched{impl_->stdoutFd, POLLIN, 0};
            const auto ready = ::poll(&watched, 1, static_cast<int>(left));
            if (ready < 0 && errno == EINTR) continue;
            if (ready <= 0) continue;
        }
        char buffer[65536];
        const auto count = ::read(impl_->stdoutFd, buffer, sizeof(buffer));
        if (count < 0 && errno == EINTR) continue;
        if (count <= 0) return false;
        pending.append(buffer, static_cast<std::size_t>(count));
    }
}
#else

ChildProcess::ChildProcess(const std::vector<std::vector<std::string>>& commands, const std::vector<std::pair<std::string, std::string>>& environment,
                           bool echoDiagnostics)
    : impl_(new Impl) {
    impl_->echo = echoDiagnostics;
    for (const auto& [name, value] : environment) SetEnvironmentVariableW(windowsCommandLine::wide(name).c_str(), windowsCommandLine::wide(value).c_str());
    std::string tried;
    for (const auto& command : commands) {
        if (command.empty()) continue;
        SECURITY_ATTRIBUTES attributes{sizeof(SECURITY_ATTRIBUTES), NULL, TRUE};
        HANDLE inRead, inWrite, outRead, outWrite, errRead, errWrite;
        if (!CreatePipe(&inRead, &inWrite, &attributes, 0) || !CreatePipe(&outRead, &outWrite, &attributes, 0) || !CreatePipe(&errRead, &errWrite, &attributes, 0)) {
            throw std::runtime_error("Could not make the pipes to start a program.");
        }
        SetHandleInformation(inWrite, HANDLE_FLAG_INHERIT, 0);
        SetHandleInformation(outRead, HANDLE_FLAG_INHERIT, 0);
        SetHandleInformation(errRead, HANDLE_FLAG_INHERIT, 0);
        STARTUPINFOW startup{};
        startup.cb = sizeof(startup);
        startup.hStdInput = inRead;
        startup.hStdOutput = outWrite;
        startup.hStdError = errWrite;
        startup.dwFlags = STARTF_USESTDHANDLES;
        PROCESS_INFORMATION information{};
        std::wstring line = konjugate::windowsCommandLine::wide(konjugate::windowsCommandLine::commandLine(command.front(), {command.begin() + 1, command.end()}));
        // Started suspended and put in a job of its own before it runs, so what it starts in turn is in the job too and is ended with it,
        // and so the whole job ends when the engine does, however it ends (the job's last handle closing kills what is in it).
        const BOOL started = CreateProcessW(NULL, line.data(), NULL, NULL, TRUE, CREATE_NO_WINDOW | CREATE_SUSPENDED, NULL, NULL, &startup, &information);
        CloseHandle(inRead);
        CloseHandle(outWrite);
        CloseHandle(errWrite);
        if (!started) {
            for (HANDLE handle : {inWrite, outRead, errRead}) CloseHandle(handle);
            tried += (tried.empty() ? "" : ", ") + command[0];
            continue;
        }
        HANDLE job = CreateJobObjectW(NULL, NULL);
        if (job) {
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits)) ||
                !AssignProcessToJobObject(job, information.hProcess)) {
                CloseHandle(job);
                job = NULL;
            }
        }
        ResumeThread(information.hThread);
        CloseHandle(information.hThread);
        impl_->job = job;
        impl_->process = information.hProcess;
        impl_->stdinWrite = inWrite;
        impl_->stdoutRead = outRead;
        impl_->stderrRead = errRead;
        impl_->stderrReader = std::thread([impl = impl_] {
            char buffer[1024];
            DWORD count = 0;
            while (ReadFile(impl->stderrRead, buffer, sizeof(buffer), &count, NULL) && count) impl->keep(buffer, count);
        });
        return;
    }
    delete impl_;
    throw std::runtime_error("None of these could be started: " + tried + ".");
}

ChildProcess::~ChildProcess() {
    if (impl_->stdinWrite) CloseHandle(impl_->stdinWrite);
    if (impl_->process) {
        if (WaitForSingleObject(impl_->process, 200) != WAIT_OBJECT_0) TerminateProcess(impl_->process, 1);
        CloseHandle(impl_->process);
    }
    if (impl_->job) {
        TerminateJobObject(impl_->job, 1);
        CloseHandle(impl_->job);
    }
    if (impl_->stdoutRead) CloseHandle(impl_->stdoutRead);
    if (impl_->stderrReader.joinable()) impl_->stderrReader.join();
    if (impl_->stderrRead) CloseHandle(impl_->stderrRead);
    delete impl_;
}

void ChildProcess::writeFrame(const std::string& payload) {
    const auto frame = frameHeader(payload.size()) + payload;
    DWORD written = 0;
    if (!WriteFile(impl_->stdinWrite, frame.data(), static_cast<DWORD>(frame.size()), &written, NULL) || written != frame.size()) {
        throw std::runtime_error("The program stopped taking input.");
    }
}

bool ChildProcess::readFrame(std::string& payload, std::chrono::milliseconds limit) {
    const auto deadline = limit == noLimit ? std::chrono::steady_clock::time_point::max() : std::chrono::steady_clock::now() + limit;
    auto& pending = impl_->pending;
    while (true) {
        if (pending.size() >= 4) {
            const auto size = frameLength(pending);
            if (pending.size() >= 4 + static_cast<std::size_t>(size)) {
                payload = pending.substr(4, size);
                pending.erase(0, 4 + static_cast<std::size_t>(size));
                return true;
            }
        }
        if (limit == noLimit) {
            // No deadline: a blocking read, with no polling between a provider's evaluations.
            char buffer[65536];
            DWORD count = 0;
            if (!ReadFile(impl_->stdoutRead, buffer, sizeof(buffer), &count, NULL) || !count) return false;
            pending.append(buffer, count);
            continue;
        }
        if (std::chrono::steady_clock::now() >= deadline) throw std::runtime_error("The program did not answer within " + std::to_string(limit.count() / 1000) + " s.");
        DWORD available = 0;
        if (!PeekNamedPipe(impl_->stdoutRead, NULL, 0, NULL, &available, NULL)) return false;
        if (!available) {
            std::this_thread::sleep_for(std::chrono::milliseconds(1));
            continue;
        }
        char buffer[65536];
        DWORD count = 0;
        if (!ReadFile(impl_->stdoutRead, buffer, available < sizeof(buffer) ? available : sizeof(buffer), &count, NULL) || !count) return false;
        pending.append(buffer, count);
    }
}
#endif

void endChildProcessGroups() noexcept {
#ifndef _WIN32
    for (auto& slot : liveGroups) {
        const pid_t group = slot.load();
        if (group > 0) ::kill(-group, SIGKILL);
    }
#endif
}

std::string ChildProcess::diagnostics() const {
    std::lock_guard lock(impl_->diagnosticsMutex);
    return impl_->diagnostics;
}

}
