import jwt from 'jsonwebtoken';

// Mismas opciones, firma, SECRET y expiración que verifyToken heredado.
export const verifySessionToken = token => jwt.verify(token, process.env.SECRET);
