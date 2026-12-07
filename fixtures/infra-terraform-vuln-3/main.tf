resource "aws_ebs_volume" "data" {
  availability_zone = "us-east-1a"
  size              = 20
  encrypted         = false
}

resource "aws_db_instance" "main" {
  identifier          = "fixture-db"
  engine              = "postgres"
  instance_class      = "db.t3.micro"
  allocated_storage   = 20
  username            = "fixture"
  password            = var.db_password
  storage_encrypted   = false
  skip_final_snapshot = true
}

variable "db_password" {
  type      = string
  sensitive = true
}
