# Outbound connections from Core

Pi host command rules do not control the server's container connections.
The default Compose bridge allows outbound connections. For a home setup,
inventory enabled services first. Leave unused connectors unconfigured.
Record working destinations and retain a private copy of Compose and the
environment file before changing anything.

| Destination            | When needed                                       | Probe and failure signal                                                                                                                  |
| ---------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Model API              | Chat and model-backed work                        | Use a test account and an approved budget for a minimal prompt. A local mock can check transport without spending tokens.                 |
| Push Relay             | Device pairing, delivery and revocation           | Check capabilities and the protected operations view separately. A pending revocation needs another check after reconnecting.             |
| Notification providers | Enabled webhooks, SMTP, bots and topics           | Send a test to an authorized sandbox recipient. An HTTP success can still carry a rejected receipt. Confirm inbox delivery independently. |
| LAN services           | Container, file and download inspection           | Run a read-only check. Preserve partial coverage and check credentials on 401 or 403.                                                     |
| MCP                    | Configured remote servers and their provider APIs | Refresh tools and run one permitted read. A stdio server may open its own connections.                                                    |
| DNS                    | Endpoints addressed by name                       | Resolve from the container. A lookup error precedes TLS and authentication. Track resolver traffic separately.                            |
| Proxy                  | Only clients explicitly configured for it         | Verify proxy access logs using destination and outcome only. Check for 407 and verify that direct paths are restricted.                   |

## Managed deployments

Enforce the policy on the container network or its host firewall. Allow the
required resolver, internal services and an approved outbound proxy. Configure
each compatible client to use the proxy. A proxy variable alone cannot stop
direct connections. Account for IPv4, IPv6, published ports, host services
and the Docker gateway. [Docker internal bridges](https://docs.docker.com/reference/cli/docker/network/create/#network-internal-mode---internal)
still permit peers and may allow host gateway access. Use explicit host rules
for those paths. Keep the Relay's outbound Apple connections separate.

1. Observe normal operation with destination, protocol, port and response class.
   Exclude credentials, paths, headers, payloads and full URLs from logs.
2. In a staging network, apply the allow list. Repeat the required probes,
   include a deliberately unapproved fixture and test one invalid credential
   against an allowed endpoint. Timeouts alone cannot identify policy errors.
   Compare with the baseline, resolver results and firewall decisions.
3. On regression restore the saved network membership and policy, recreate
   the staging container using its original configuration and repeat every
   probe. Verify queued approvals and revocations before retrying requests.

## Local regression

Run from a Core checkout with Docker Engine and Node installed.

```sh
image=$(docker build --quiet .) &&
  node scripts/check-container-egress.mjs "$image"
```

The check creates two temporary internal bridge networks, a real Core and
two HTTP fixtures. It performs a simulated model request from the Core network
namespace, a Core container inspection and a Core Slack test with a local
receipt. The second fixture is reachable, blocked after disconnecting its
network, then reachable again. An invalid credential still produces HTTP 401
on the allowed route. Neither network publishes ports.

This verifies Linux Docker bridge membership. It does not exercise public
providers, TLS interception, a production proxy, IPv6, host networking,
rootless Docker, Docker Desktop, Windows, macOS or Kubernetes.
