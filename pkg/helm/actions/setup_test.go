package actions

import (
	"fmt"
	"io/ioutil"
	"net"
	"os"
	"os/exec"
	"regexp"
	"runtime/debug"
	"strings"
	"testing"
	"time"

	"helm.sh/helm/v3/pkg/cli"

	"github.com/openshift/console/pkg/helm/chartproxy"
)

const helmModulePath = "helm.sh/helm/v3"

func setSettings(settings *cli.EnvSettings) {
	settings.RepositoryCache = os.TempDir()
	settings.RegistryConfig = os.TempDir()
	settings.RepositoryConfig = "/RepositoryConfig"
}

// helmVersionFromGoMod reads go.mod to find the Helm Go package version.
// Test binaries often have no build info (see https://go.dev/issue/33976), so we parse go.mod instead.
func helmVersionFromGoMod() string {
	for _, path := range []string{"go.mod", "../go.mod", "../../go.mod", "../../../go.mod"} {
		data, err := ioutil.ReadFile(path)
		if err != nil {
			continue
		}
		// Match line like "	helm.sh/helm/v3 v3.18.5" or "	helm.sh/helm/v3 v3.18.5 // indirect".
		re := regexp.MustCompile(`(?m)^\s*` + regexp.QuoteMeta(helmModulePath) + `\s+(\S+)`)
		if m := re.FindSubmatch(data); len(m) >= 2 {
			return strings.TrimSpace(string(m[1]))
		}
	}
	return ""
}

// setHelmVersionFromBuildInfo sets HELM_VERSION from the Go module's helm.sh/helm/v3
// dependency. Prefers debug.ReadBuildInfo(); when that is empty for test binaries (Go #33976),
// falls back to parsing go.mod.
func setHelmVersionFromBuildInfo() error {
	var version string
	if info, ok := debug.ReadBuildInfo(); ok {
		for _, dep := range info.Deps {
			if dep.Path == helmModulePath && dep.Version != "" {
				version = dep.Version
				break
			}
		}
	}
	if version == "" {
		version = helmVersionFromGoMod()
	}
	if version != "" {
		err := os.Setenv("HELM_VERSION", version)
		if err != nil {
			return fmt.Errorf("Error setting HELM_VERSION: %w", err)
		}
	}
	return nil
}

func TestMain(m *testing.M) {
	setSettings(settings)
	// The chart registries used by these tests run on localhost/loopback, which
	// production checks reject. Relax both the chart URL guard and repository
	// index checks so the fixtures remain reachable. Strict behavior is covered
	// by TestValidateChartURL and the chartproxy repository URL tests.
	validateChartURL = func(string) error { return nil }
	chartproxy.SetAllowLoopbackTargetsForTest(true)
	time.Sleep(10 * time.Second)
	if err := setHelmVersionFromBuildInfo(); err != nil {
		panic(err)
	}
	retCode := startTests(m)
	os.Exit(retCode)
}

func startTests(m *testing.M) (exitCode int) {
	defer func() {
		// Wait for the stop scripts. They SIGKILL a fixture that is still
		// running after SIGTERM, so its output pipes are closed before this
		// process exits. go test fails the package when a child still holds
		// those pipes.
		if err := ExecuteScript("./testdata/chartmuseum-stop.sh", true); err != nil {
			fmt.Fprintln(os.Stderr, "Warning: chartmuseum-stop.sh failed:", err)
			exitCode = 1
		}
		if err := ExecuteScript("./testdata/zot-stop.sh", true); err != nil {
			fmt.Fprintln(os.Stderr, "Warning: zot-stop.sh failed:", err)
			exitCode = 1
		}
		if err := ExecuteScript("./testdata/cleanupNonTls.sh", true); err != nil {
			fmt.Fprintln(os.Stderr, "Warning: cleanupNonTls.sh failed:", err)
			exitCode = 1
		}
		if err := ExecuteScript("./testdata/cleanup.sh", true); err != nil {
			fmt.Fprintln(os.Stderr, "Warning: cleanup.sh failed:", err)
			exitCode = 1
		}

	}()
	if err := setupTestWithTls(); err != nil {
		panic(err)
	}
	if err := setupTestWithoutTls(); err != nil {
		panic(err)
	}
	if err := setupTestBasicAuth(); err != nil {
		panic(err)
	}
	return m.Run()
}

func setupTestWithTls() error {
	if err := ExecuteScript("./testdata/downloadChartmuseum.sh", true); err != nil {
		return err
	}
	if err := ExecuteScript("./testdata/createTlsSecrets.sh", true); err != nil {
		return err
	}
	if err := ExecuteScript("./testdata/chartmuseum.sh", false); err != nil {
		return err
	}
	// Wait immediately — do not interleave long downloads before readiness.
	if err := waitForTCP("127.0.0.1:9443", 30*time.Second, "./chartmuseum-9443.log"); err != nil {
		return fmt.Errorf("chartmuseum not ready: %w", err)
	}
	if err := ExecuteScript("./testdata/downloadZot.sh", true); err != nil {
		return err
	}
	if err := ExecuteScript("./testdata/zot.sh", false); err != nil {
		return err
	}
	if err := ExecuteScript("./testdata/downloadHelm.sh", true); err != nil {
		return err
	}
	if err := waitForTCP("127.0.0.1:5443", 30*time.Second); err != nil {
		return fmt.Errorf("zot (TLS) not ready: %w", err)
	}
	if err := ExecuteScript("./testdata/cacertCreate.sh", true); err != nil {
		return err
	}
	if err := ExecuteScript("./testdata/uploadCharts.sh", true); err != nil {
		return err
	}
	if err := ExecuteScript("./testdata/uploadOciCharts.sh", true, "--tls"); err != nil {
		return err
	}
	return nil
}

func setupTestWithoutTls() error {
	if err := ExecuteScript("./testdata/chartmuseumWithoutTls.sh", false); err != nil {
		return err
	}
	if err := ExecuteScript("./testdata/zotWithoutTls.sh", false); err != nil {
		return err
	}
	if err := waitForTCP("127.0.0.1:9181", 30*time.Second); err != nil {
		return fmt.Errorf("chartmuseum (no TLS) not ready: %w", err)
	}
	if err := waitForTCP("127.0.0.1:5000", 30*time.Second); err != nil {
		return fmt.Errorf("zot (no TLS) not ready: %w", err)
	}
	if err := ExecuteScript("./testdata/uploadChartsWithoutTls.sh", true); err != nil {
		return err
	}
	if err := ExecuteScript("./testdata/uploadOciCharts.sh", true, "--no-tls"); err != nil {
		return err
	}
	return nil
}

func setupTestBasicAuth() error {
	setSettings(settings)
	if err := ExecuteScript("./testdata/chartmuseumWithBasicAuth.sh", false); err != nil {
		return err
	}
	if err := waitForTCP("127.0.0.1:8181", 30*time.Second); err != nil {
		return fmt.Errorf("chartmuseum (basic auth) not ready: %w", err)
	}
	if err := ExecuteScript("./testdata/uploadChartsWithBasicAuth.sh", true); err != nil {
		return err
	}
	return nil
}

func setupTestOCIBasicAuth() error {
	if err := ExecuteScript("./testdata/zotWithBasicAuth.sh", false); err != nil {
		return err
	}
	if err := waitForTCP("127.0.0.1:5001", 30*time.Second); err != nil {
		return fmt.Errorf("zot (basic auth) not ready: %w", err)
	}
	if err := ExecuteScript("./testdata/uploadOciCharts.sh", true, "--basic-auth"); err != nil {
		return err
	}
	return nil
}

func waitForTCP(addr string, timeout time.Duration, logFiles ...string) error {
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		conn, err := net.DialTimeout("tcp", addr, time.Second)
		if err == nil {
			conn.Close()
			return nil
		}
		time.Sleep(time.Second)
	}
	for _, f := range logFiles {
		if data, err := os.ReadFile(f); err == nil && len(data) > 0 {
			fmt.Fprintf(os.Stderr, "=== %s ===\n%s\n", f, string(data))
		}
	}
	// Dump listening ports (Linux ss; macOS/BSD fall back to lsof)
	if ssCmd := exec.Command("ss", "-tlnp"); ssCmd != nil {
		if out, err := ssCmd.CombinedOutput(); err == nil {
			fmt.Fprintf(os.Stderr, "=== ss -tlnp ===\n%s\n", string(out))
		}
	}
	if lsofCmd := exec.Command("lsof", "-nP", "-iTCP", "-sTCP:LISTEN"); lsofCmd != nil {
		if out, err := lsofCmd.CombinedOutput(); err == nil {
			fmt.Fprintf(os.Stderr, "=== lsof -nP -iTCP -sTCP:LISTEN ===\n%s\n", string(out))
		}
	}
	// Check chartmuseum PID file; use kill -0 (works on macOS; /proc is Linux-only)
	for _, pidFile := range []string{"./chartmuseum-tls.pid"} {
		if data, err := os.ReadFile(pidFile); err == nil {
			pidStr := strings.TrimSpace(string(data))
			fmt.Fprintf(os.Stderr, "=== %s: %s ===\n", pidFile, pidStr)
			if checkCmd := exec.Command("kill", "-0", pidStr); checkCmd != nil {
				if out, err := checkCmd.CombinedOutput(); err == nil {
					fmt.Fprintf(os.Stderr, "PID %s: alive\n", pidStr)
				} else {
					fmt.Fprintf(os.Stderr, "PID %s: not running (%v) %s\n", pidStr, err, string(out))
				}
			}
		}
	}
	return fmt.Errorf("timed out waiting for %s after %s", addr, timeout)
}

func ExecuteScript(filepath string, waitForCompletion bool, args ...string) error {
	tlsCmd := exec.Command(filepath, args...)
	tlsCmd.Stdout = os.Stdout
	tlsCmd.Stderr = os.Stderr
	err := tlsCmd.Start()
	if err != nil {
		bytes, _ := ioutil.ReadAll(os.Stderr)
		return fmt.Errorf("Error starting program :%s:%s:%w", filepath, string(bytes), err)
	}
	if waitForCompletion {
		err = tlsCmd.Wait()
		if err != nil {
			bytes, _ := ioutil.ReadAll(os.Stderr)
			return fmt.Errorf("Error waiting program :%s:%s:%w", filepath, string(bytes), err)
		}
	}
	return nil
}
