resource "aws_kms_key" "data" {
  description         = "data key"
  enable_key_rotation = true
}

resource "aws_ebs_volume" "data" {
  availability_zone = "us-east-1a"
  size              = 20
  encrypted         = true
  kms_key_id        = aws_kms_key.data.arn
}

resource "aws_db_instance" "main" {
  identifier                      = "fixture-db-safe"
  engine                          = "postgres"
  instance_class                  = "db.t3.micro"
  allocated_storage               = 20
  username                        = "fixture"
  password                        = var.db_password
  storage_encrypted               = true
  kms_key_id                      = aws_kms_key.data.arn
  backup_retention_period         = 7
  iam_database_authentication_enabled = true
  performance_insights_enabled    = true
  performance_insights_kms_key_id = aws_kms_key.data.arn
  publicly_accessible             = false
  deletion_protection             = true
  skip_final_snapshot             = false
}

variable "db_password" {
  type      = string
  sensitive = true
}
