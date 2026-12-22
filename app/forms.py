from flask_wtf import FlaskForm
from wtforms import BooleanField, EmailField, PasswordField, StringField
from wtforms.validators import DataRequired, Email, EqualTo, Length, Regexp, ValidationError

PASSWORD_RULES = [
    DataRequired(message="Enter a password."),
    Length(min=8, max=128, message="Use at least 8 characters."),
    Regexp(r"^(?=.*[A-Za-z])(?=.*\d).+$", message="Include at least one letter and one number."),
]


class LoginForm(FlaskForm):
    email = EmailField("Email", validators=[DataRequired(message="Enter your email."), Email(message="Enter a valid email.")])
    password = PasswordField("Password", validators=[DataRequired(message="Enter your password.")])
    remember = BooleanField("Keep me signed in")


class RegisterForm(FlaskForm):
    name = StringField("Full name", validators=[DataRequired(message="Enter your name."), Length(min=2, max=120)])
    email = EmailField("Email", validators=[DataRequired(message="Enter your email."), Email(message="Enter a valid email."), Length(max=255)])
    password = PasswordField("Password", validators=PASSWORD_RULES)
    confirm = PasswordField("Confirm password", validators=[DataRequired(message="Confirm your password."),
                                                            EqualTo("password", message="Passwords do not match.")])


class ProfileForm(FlaskForm):
    name = StringField("Full name", validators=[DataRequired(message="Enter your name."), Length(min=2, max=120)])


class PasswordForm(FlaskForm):
    current = PasswordField("Current password", validators=[DataRequired(message="Enter your current password.")])
    password = PasswordField("New password", validators=PASSWORD_RULES)
    confirm = PasswordField("Confirm new password", validators=[DataRequired(), EqualTo("password", message="Passwords do not match.")])

    def validate_password(self, field):
        if field.data == self.current.data:
            raise ValidationError("New password must differ from the current one.")
