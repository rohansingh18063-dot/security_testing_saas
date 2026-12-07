resource "aws_security_group" "admin" {
  name        = "fixture-admin-safe"
  description = "Admin access from the office range only"

  ingress {
    description = "ssh from the office range"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = ["203.0.113.0/24"]
  }

  egress {
    description = "https out to the office proxy"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["203.0.113.0/24"]
  }
}
