use std::error::Error;
use std::fmt;
use std::io;
use std::num::ParseIntError;
use std::path::PathBuf;

#[derive(Debug)]
pub enum InputError {
    UnknownPolicy,
    NightsNumber(ParseIntError),
    NightsRange,
    AmountNumber(ParseIntError),
    AmountRange,
}

impl fmt::Display for InputError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let message = match self {
            Self::UnknownPolicy => {
                "请选择差旅制度 travel/expense-policy@v1 或 travel/expense-policy@v2"
            }
            Self::NightsNumber(_) => "晚数必须是整数",
            Self::NightsRange => "晚数必须在 1 到 365 之间",
            Self::AmountNumber(_) => "金额必须是整数元",
            Self::AmountRange => "金额必须在 0 到 1000000 元之间",
        };
        f.write_str(message)
    }
}

impl Error for InputError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::NightsNumber(source) | Self::AmountNumber(source) => Some(source),
            _ => None,
        }
    }
}

#[derive(Debug)]
pub enum PolicyError {
    Read { path: PathBuf, source: io::Error },
    RateNumber(ParseIntError),
    RateRange,
}

impl fmt::Display for PolicyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Read { path, .. } => write!(f, "无法读取制度文件 {}", path.display()),
            Self::RateNumber(_) => f.write_str("制度文件中的每晚额度必须是整数"),
            Self::RateRange => f.write_str("制度文件中的每晚额度必须在 1 到 100000 元之间"),
        }
    }
}

impl Error for PolicyError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::Read { source, .. } => Some(source),
            Self::RateNumber(source) => Some(source),
            Self::RateRange => None,
        }
    }
}

#[derive(Debug)]
pub enum CheckError {
    Input(InputError),
    Policy(PolicyError),
}

impl fmt::Display for CheckError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Input(_) => f.write_str("申请输入无效"),
            Self::Policy(_) => f.write_str("无法获取制度额度"),
        }
    }
}

impl Error for CheckError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::Input(source) => Some(source),
            Self::Policy(source) => Some(source),
        }
    }
}

impl From<InputError> for CheckError {
    fn from(error: InputError) -> Self {
        Self::Input(error)
    }
}

impl From<PolicyError> for CheckError {
    fn from(error: PolicyError) -> Self {
        Self::Policy(error)
    }
}
